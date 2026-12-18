import {
  Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Injectable, Logger, NotFoundException, Param,
  ParseUUIDPipe, Post, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, Matches, MinLength } from 'class-validator';
import { randomInt, randomUUID } from 'node:crypto';
import { audit } from './audit';
import { decrypt, encrypt, hashOtp, sameBytes } from './crypto';
import { Db, Queryable } from './db';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { Text } from './phone';
import { SmsSender } from './sms';

const CODE_TRIES = 3;

class HealthNoDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^MR-\d{8}$/, { message: 'الرقم الصحي غير صحيح' }) healthNo: string;
}
class EmergencyDto extends HealthNoDto {
  @Text(500) @MinLength(10, { message: 'اكتب سبب الفتح الطارئ بوضوح' }) reason: string;
}
class CodeDto {
  @Matches(/^\d{4}$/) code: string;
}
class ReviewDto {
  @IsIn(['accepted', 'investigate']) result: 'accepted' | 'investigate';
}

@Injectable()
export class AccessService {
  private readonly log = new Logger('Access');
  constructor(private readonly db: Db, private readonly sms: SmsSender) {}

  /** رسالة إلى من يدير ملف المريض. يعيد عدد الرسائل التي أُرسلت. */
  async notify(patientId: string, text: string): Promise<number> {
    const phones = await this.db.all<{ phone: string }>(
      'SELECT u.phone FROM patient_guardians g JOIN users u ON u.id = g.user_id WHERE g.patient_id = $1', [patientId]);
    const sent = await Promise.allSettled(phones.map((p) => this.sms.send(p.phone, text)));
    const ok = sent.filter((r) => r.status === 'fulfilled').length;
    if (ok < phones.length) this.log.warn(`SMS failed for ${phones.length - ok} recipient(s)`);
    return ok;
  }

  async assertGuardian(q: Queryable, actor: Actor, patientId: string) {
    const { rowCount } = await q.query(
      'SELECT 1 FROM patient_guardians WHERE patient_id = $1 AND user_id = $2', [patientId, actor.userId]);
    if (!rowCount) throw new NotFoundException('الملف غير موجود');
  }

  /** كل قراءة أو كتابة للطبيب تمر من هنا */
  async assertOpen(q: Queryable, actor: Actor, patientId: string): Promise<string> {
    const { rows: [g] } = await q.query(
      `SELECT id FROM access_grants WHERE patient_id = $1 AND membership_id = $2 AND status = 'active' AND expires_at > now()
       ORDER BY expires_at DESC LIMIT 1`, [patientId, actor.membership!.id]);
    if (!g) throw new ForbiddenException('الملف مغلق. اطلب موافقة المريض');
    return g.id;
  }

  private async findPatient(q: Queryable, healthNo: string) {
    const { rows: [p] } = await q.query('SELECT id FROM patients WHERE health_no = $1', [healthNo]);
    if (!p) throw new NotFoundException('لا يوجد مريض بهذا الرقم');
    return p.id as string;
  }

  private async doctorName(q: Queryable, actor: Actor) {
    const { rows: [m] } = await q.query('SELECT display_name FROM memberships WHERE id = $1', [actor.membership!.id]);
    return m.display_name as string;
  }

  async request(actor: Actor, healthNo: string) {
    const id = randomUUID();
    const code = String(randomInt(0, 10_000)).padStart(4, '0');
    const { patientId, doctor } = await this.db.tx(async (c) => {
      // قفل العضوية يجعل حساب الحدود صحيحًا مع الطلبات المتزامنة
      await c.query('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE', [actor.membership!.id]);
      const { rows: [hour] } = await c.query(
        `SELECT count(*)::int AS n FROM access_grants WHERE membership_id = $1 AND created_at > now() - interval '1 hour'`,
        [actor.membership!.id]);
      if (hour.n >= 40) throw new HttpException('طلبات كثيرة. انتظر قليلًا', 429);
      const pid = await this.findPatient(c, healthNo);
      const { rows: [day] } = await c.query(
        `SELECT count(*)::int AS n FROM access_grants WHERE membership_id = $1 AND patient_id = $2 AND kind = 'consent'
         AND created_at > now() - interval '1 day'`, [actor.membership!.id, pid]);
      if (day.n >= 5) throw new HttpException('بلغت الحد اليومي لطلب هذا الملف', 429);
      await c.query(`UPDATE access_grants SET status = 'ended' WHERE patient_id = $1 AND membership_id = $2 AND status = 'pending'`,
        [pid, actor.membership!.id]);
      await c.query(
        `INSERT INTO access_grants (id, patient_id, membership_id, kind, status, code_hash, code_sealed, code_expires_at)
         VALUES ($1,$2,$3,'consent','pending',$4,$5, now() + interval '15 minutes')`,
        [id, pid, actor.membership!.id, hashOtp(id, code), encrypt(Buffer.from(code))]);
      await audit(c, actor, { action: 'access.request', targetType: 'patient', targetId: pid });
      return { patientId: pid, doctor: await this.doctorName(c, actor) };
    });
    const sent = await this.notify(patientId, `${doctor} يطلب فتح ملفك. رمز الموافقة: ${code}. أعطه له فقط إذا كنت موافقًا.`);
    // الرمز يظهر أيضًا في تطبيق المريض، لذلك لا يفشل الطلب إذا لم تصل الرسالة
    return { requestId: id, smsSent: sent > 0 };
  }

  async unlock(actor: Actor, requestId: string, code: string) {
    const result = await this.db.tx(async (c) => {
      const { rows: [g] } = await c.query(
        `SELECT id, patient_id, code_hash, attempts FROM access_grants
         WHERE id = $1 AND membership_id = $2 AND status = 'pending' AND code_expires_at > now() FOR UPDATE`,
        [requestId, actor.membership!.id]);
      if (!g) return null;
      if (!sameBytes(g.code_hash, hashOtp(g.id, code))) {
        const failed = g.attempts + 1 >= CODE_TRIES;
        await c.query(`UPDATE access_grants SET attempts = attempts + 1, status = $2 WHERE id = $1`,
          [g.id, failed ? 'failed' : 'pending']);
        await audit(c, actor, { action: 'access.wrong_code', targetType: 'patient', targetId: g.patient_id });
        return null;
      }
      const { rows: [open] } = await c.query(
        `UPDATE access_grants SET status = 'active', code_hash = NULL, code_sealed = NULL, expires_at = now() + interval '24 hours'
         WHERE id = $1 RETURNING patient_id AS "patientId", expires_at AS "expiresAt"`, [g.id]);
      await audit(c, actor, { action: 'access.opened', targetType: 'patient', targetId: g.patient_id });
      return open;
    });
    if (!result) throw new UnauthorizedException('الرمز غير صحيح أو انتهت مدته');
    return result;
  }

  async emergency(actor: Actor, dto: EmergencyDto) {
    const { open, doctor } = await this.db.tx(async (c) => {
      const pid = await this.findPatient(c, dto.healthNo);
      const { rows: [g] } = await c.query(
        `INSERT INTO access_grants (patient_id, membership_id, kind, status, reason, expires_at)
         VALUES ($1,$2,'emergency','active',$3, now() + interval '1 hour')
         RETURNING patient_id AS "patientId", expires_at AS "expiresAt"`, [pid, actor.membership!.id, dto.reason]);
      await audit(c, actor, { action: 'access.emergency', targetType: 'patient', targetId: pid });
      return { open: g, doctor: await this.doctorName(c, actor) };
    });
    await this.notify(open.patientId, `فتح ${doctor} ملفك في حالة طارئة لمدة ساعة. ستراجع الإدارة السبب.`);
    return open;
  }

  mine(actor: Actor) {
    return this.db.all(
      `SELECT g.id, g.patient_id AS "patientId", p.full_name AS "fullName", g.kind, g.expires_at AS "expiresAt"
       FROM access_grants g JOIN patients p ON p.id = g.patient_id
       WHERE g.membership_id = $1 AND g.status = 'active' AND g.expires_at > now() ORDER BY g.created_at DESC`,
      [actor.membership!.id]);
  }

  /** ما يراه المريض: الطلبات، ومن يستطيع الفتح الآن، والسجل */
  async forPatient(actor: Actor, patientId: string) {
    await this.assertGuardian(this.db.pool, actor, patientId);
    const rows = await this.db.all(
      `SELECT g.id, g.kind, g.reason, g.review, g.created_at AS "createdAt", g.expires_at AS "expiresAt", g.code_sealed,
         CASE WHEN g.status = 'active' AND g.expires_at <= now() THEN 'ended'
              WHEN g.status = 'pending' AND g.code_expires_at <= now() THEN 'ended' ELSE g.status END AS status,
         m.display_name AS doctor, m.specialty, f.name AS facility
       FROM access_grants g JOIN memberships m ON m.id = g.membership_id LEFT JOIN facilities f ON f.id = m.facility_id
       WHERE g.patient_id = $1 ORDER BY g.created_at DESC LIMIT 100`, [patientId]);
    const grants = rows.map(({ code_sealed, ...g }) => ({
      ...g, code: g.status === 'pending' && code_sealed ? decrypt(code_sealed).toString() : undefined,
    }));
    const log = await this.db.all(
      `SELECT a.at, a.action, coalesce(m.display_name, 'أنت أو العائلة') AS who, f.name AS facility
       FROM audit_log a LEFT JOIN memberships m ON m.id = a.membership_id LEFT JOIN facilities f ON f.id = m.facility_id
       WHERE a.target_type = 'patient' AND a.target_id = $1 ORDER BY a.id DESC LIMIT 200`, [patientId]);
    return { grants, log };
  }

  /** رفض طلب أو إغلاق ملف مفتوح */
  close(actor: Actor, patientId: string, grantId: string) {
    return this.db.tx(async (c) => {
      await this.assertGuardian(c, actor, patientId);
      const { rows: [g] } = await c.query(
        `UPDATE access_grants SET status = CASE status WHEN 'pending' THEN 'denied' ELSE 'ended' END,
           code_hash = NULL, code_sealed = NULL
         WHERE id = $1 AND patient_id = $2 AND status IN ('pending','active') RETURNING status`, [grantId, patientId]);
      if (!g) throw new NotFoundException('لا يوجد إذن مفتوح');
      await audit(c, actor, { action: `access.${g.status}`, targetType: 'patient', targetId: patientId });
    });
  }

  emergencies() {
    return this.db.all(
      `SELECT g.id, p.health_no AS "healthNo", m.display_name AS doctor, f.name AS facility, g.reason, g.created_at AS "createdAt"
       FROM access_grants g JOIN patients p ON p.id = g.patient_id JOIN memberships m ON m.id = g.membership_id
       JOIN facilities f ON f.id = m.facility_id WHERE g.kind = 'emergency' AND g.review IS NULL ORDER BY g.created_at`);
  }

  review(actor: Actor, id: string, result: ReviewDto['result']) {
    return this.db.tx(async (c) => {
      const { rows: [g] } = await c.query(
        `UPDATE access_grants g SET review = $2, reviewed_by = $3, reviewed_at = now()
         WHERE g.id = $1 AND g.kind = 'emergency' AND g.review IS NULL
           AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.id = g.membership_id AND m.user_id = $3)
         RETURNING patient_id`, [id, result, actor.userId]);
      if (!g) throw new NotFoundException('لا يوجد فتح طارئ يمكنك مراجعته');
      await audit(c, actor, { action: `access.review_${result}`, targetType: 'patient', targetId: g.patient_id });
    });
  }
}

@ApiTags('فتح الملف')
@Controller()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Member('record.read') @Post('access/requests')
  request(@CurrentActor() a: Actor, @Body() dto: HealthNoDto) { return this.access.request(a, dto.healthNo); }

  @Member('record.read') @HttpCode(200) @Post('access/requests/:id/unlock')
  unlock(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CodeDto) {
    return this.access.unlock(a, id, dto.code);
  }

  @Member('record.read') @Post('access/emergency')
  emergency(@CurrentActor() a: Actor, @Body() dto: EmergencyDto) { return this.access.emergency(a, dto); }

  @Member('record.read') @Get('access/open')
  mine(@CurrentActor() a: Actor) { return this.access.mine(a); }

  @SignedIn() @Get('patients/:id/access')
  forPatient(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.access.forPatient(a, id); }

  @SignedIn() @HttpCode(204) @Post('patients/:id/access/:grantId/close')
  close(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Param('grantId', ParseUUIDPipe) g: string) {
    return this.access.close(a, id, g);
  }

  @Member('emergency.review') @Get('admin/emergencies')
  emergencies() { return this.access.emergencies(); }

  @Member('emergency.review') @HttpCode(204) @Post('admin/emergencies/:id/review')
  review(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto) {
    return this.access.review(a, id, dto.result);
  }
}
