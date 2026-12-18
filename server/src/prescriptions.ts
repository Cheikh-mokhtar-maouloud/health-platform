import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Injectable,
  NotFoundException, Param, ParseUUIDPipe, Post, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches,
  Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { randomInt, randomUUID } from 'node:crypto';
import { AccessService } from './access';
import { audit } from './audit';
import { clock } from './clock';
import { config } from './config';
import { decrypt, encrypt, hashOtp, hashToken, newToken, sameBytes } from './crypto';
import { Db, Queryable } from './db';
import { allergyConflicts, drugKey } from './drugs';
import { Actor, CurrentActor, Member, Public, SignedIn } from './guard';
import { IsPhone, Text } from './phone';
import { currentShare, schedule } from './shares';

type Channel = 'app' | 'paper';

class ItemDto {
  @Text(160) drug: string;
  @Text(300) dose: string;
  /** علب في كل حصة */
  @IsInt() @Min(1) @Max(50) quantity: number;
}
class PrescribeDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => ItemDto) items: ItemDto[];
  @IsOptional() @IsUUID() visitId?: string;
  /** 1 = وصفة عادية، أكثر = دواء دائم */
  @IsOptional() @IsInt() @Min(1) @Max(12) shares = 1;
  @IsOptional() @IsIn([1, 2, 3]) intervalMonths = 1;
  @IsOptional() @IsInt() @Min(0) @Max(10) earlyDays = 7;
  @IsOptional() @IsInt() @Min(1) @Max(365) validDays = 90;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) reviewBefore?: string;
  @IsOptional() @IsIn(['app', 'paper']) channel: Channel = 'app';
  /** مطلوب عند تجاوز تحذير */
  @IsOptional() @Text(500) overrideReason?: string;
}
class ReasonDto {
  @Text(500) reason: string;
}
class ChannelDto {
  @IsIn(['app', 'paper']) channel: Channel;
}
class CheckDto {
  /** رقم الوصفة، أو ما قرأته الكاميرا من رمز QR */
  @IsString() @MaxLength(300) code: string;
}
class GiveDto {
  @IsUUID() itemId: string;
  @IsInt() @Min(1) @Max(50) quantity: number;
}
class DispenseDto extends CheckDto {
  @IsUUID() requestId: string;
  @IsInt() @Min(1) @Max(12) shareNo: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ArrayUnique((g: GiveDto) => g.itemId)
  @ValidateNested({ each: true }) @Type(() => GiveDto) items: GiveDto[];
  /** للورقة: تأكدتُ من الأصل وختمتُ خانة الحصة */
  @IsOptional() @IsBoolean() paperStamped?: boolean;
}
class PublicDispenseDto extends DispenseDto {
  @Matches(/^\d{6}$/) patientCode: string;
  @Text(160) pharmacyName: string;
  @IsPhone() pharmacyPhone: string;
}

const tokenOf = (code: string) => /(?:^|#)([A-Za-z0-9_-]{43})$/.exec(code.trim())?.[1];
const qrText = (token: string) => `${config.publicUrl}/v#${token}`;

@Injectable()
export class PrescriptionsService {
  constructor(private readonly db: Db, private readonly access: AccessService) {}

  // ---------- القراءة ----------

  private async load(q: Queryable, where: string, params: unknown[]) {
    const { rows } = await q.query(
      `SELECT r.*, m.display_name AS doctor, m.specialty, f.name AS facility, k.number, k.channel, k.token_sealed,
         (SELECT json_agg(json_build_object('id', i.id, 'drug', i.drug, 'dose', i.dose, 'quantity', i.quantity)
            ORDER BY i.position) FROM prescription_items i WHERE i.prescription_id = r.id) AS items,
         coalesce((SELECT json_agg(json_build_object('itemId', d.item_id, 'shareNo', d.share_no, 'quantity', d.quantity,
            'pharmacy', d.pharmacy_name, 'at', d.created_at) ORDER BY d.created_at)
            FROM dispensations d WHERE d.prescription_id = r.id), '[]') AS given,
         coalesce((SELECT json_object_agg(e.share_no, e.released_on) FROM early_releases e
            WHERE e.prescription_id = r.id), '{}') AS released
       FROM prescriptions r JOIN memberships m ON m.id = r.membership_id JOIN facilities f ON f.id = m.facility_id
       JOIN prescription_codes k ON k.prescription_id = r.id AND k.active
       WHERE ${where} ORDER BY r.created_at DESC`, params);
    return rows;
  }

  /** الحالة تُحسب من السجل عند كل قراءة، ولا تُخزَّن */
  private view(r: any) {
    const today = clock.today();
    const all = schedule({
      startDate: r.start_date, shares: r.shares, intervalMonths: r.interval_months, earlyDays: r.early_days,
      validDays: r.valid_days, released: r.released,
    });
    const open = r.stopped_at ? undefined : currentShare(all, today);
    const left = (item: any, no: number) =>
      item.quantity - r.given.filter((g: any) => g.itemId === item.id && g.shareNo === no).reduce((s: number, g: any) => s + g.quantity, 0);
    const shares = all.map((s) => {
      const taken = r.given.some((g: any) => g.shareNo === s.no);
      const complete = r.items.every((i: any) => left(i, s.no) === 0);
      const status = complete ? 'taken' : s.no === open?.no ? (taken ? 'partial' : 'open')
        : r.stopped_at ? (taken ? 'partial' : 'cancelled') : s.opens > today ? 'upcoming' : taken ? 'partial' : 'missed';
      return { ...s, status };
    });
    const current = open && {
      ...open,
      items: r.items.map((i: any) => ({ id: i.id, drug: i.drug, dose: i.dose, quantity: i.quantity, remaining: left(i, open.no) })),
    };
    const dispensable = !!current?.items.some((i: any) => i.remaining > 0);
    const next = r.stopped_at ? undefined : all.find((s) => s.opens > today);
    return {
      id: r.id as string, number: r.number as string, channel: r.channel as Channel,
      doctor: { name: r.doctor, specialty: r.specialty, facility: r.facility },
      createdAt: r.created_at, reviewBefore: r.review_before, longTerm: r.shares > 1,
      status: r.stopped_at ? 'stopped' : dispensable ? 'open' : next ? 'waiting' : 'finished',
      stopReason: r.stop_reason, items: r.items, shares, current, dispensable,
      nextOpens: next?.opens, given: r.given,
    };
  }

  async list(q: Queryable, patientId: string) {
    return (await this.load(q, 'r.patient_id = $1', [patientId])).map((r) => this.view(r));
  }

  /** للمريض: رمز QR يظهر فقط إذا كانت نسخة التطبيق هي الصالحة */
  async forGuardian(actor: Actor, patientId: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    return (await this.load(this.db.pool, 'r.patient_id = $1', [patientId])).map((r) => {
      const v = this.view(r);
      const usable = v.channel === 'app' && v.status !== 'stopped' && v.status !== 'finished';
      return { ...v, number: v.channel === 'app' ? v.number : undefined, qr: usable ? qrText(decrypt(r.token_sealed).toString()) : undefined };
    });
  }

  // ---------- الطبيب ----------

  private async issueCode(q: Queryable, prescriptionId: string, channel: Channel) {
    const token = newToken();
    await q.query('UPDATE prescription_codes SET active = false WHERE prescription_id = $1 AND active', [prescriptionId]);
    for (let i = 0; i < 5; i++) {
      const { rows: [k] } = await q.query(
        `INSERT INTO prescription_codes (prescription_id, number, token_hash, token_sealed, channel) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (number) DO NOTHING RETURNING number`,
        [prescriptionId, `RX-${randomInt(10_000_000, 100_000_000)}`, hashToken(token), encrypt(Buffer.from(token)), channel]);
      if (k) return { number: k.number as string, channel, qr: qrText(token) };
    }
    throw new Error('Could not allocate a prescription number');
  }

  prescribe(actor: Actor, patientId: string, dto: PrescribeDto) {
    if (dto.shares > 1 && !dto.reviewBefore) throw new BadRequestException('حدد موعد مراجعة الطبيب للدواء الدائم');
    if (dto.reviewBefore && dto.reviewBefore <= clock.today()) throw new BadRequestException('موعد المراجعة يجب أن يكون في المستقبل');
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      // قفل المريض: طبيبان لا يكتبان الدواء نفسه في اللحظة نفسها دون تحذير
      await c.query('SELECT 1 FROM patients WHERE id = $1 FOR UPDATE', [patientId]);
      if (dto.visitId) {
        const { rowCount } = await c.query('SELECT 1 FROM visits WHERE id = $1 AND patient_id = $2 AND membership_id = $3',
          [dto.visitId, patientId, actor.membership!.id]);
        if (!rowCount) throw new BadRequestException('الزيارة غير موجودة');
      }
      const warnings = await this.warnings(c, patientId, dto.items);
      if (warnings.length && !dto.overrideReason) {
        throw new ConflictException({ code: 'prescription_warnings', message: 'راجع التحذيرات قبل الحفظ', warnings });
      }
      const { rows: [r] } = await c.query(
        `INSERT INTO prescriptions (patient_id, membership_id, visit_id, start_date, shares, interval_months, early_days,
           valid_days, review_before, override_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [patientId, actor.membership!.id, dto.visitId, clock.today(), dto.shares, dto.intervalMonths, dto.earlyDays,
          dto.validDays, dto.reviewBefore, warnings.length ? dto.overrideReason : null]);
      for (const [i, item] of dto.items.entries()) {
        await c.query('INSERT INTO prescription_items (prescription_id, position, drug, dose, quantity) VALUES ($1,$2,$3,$4,$5)',
          [r.id, i, item.drug, item.dose, item.quantity]);
      }
      const code = await this.issueCode(c, r.id, dto.channel);
      await audit(c, actor, { action: 'prescription.create', targetType: 'patient', targetId: patientId,
        detail: { prescriptionId: r.id, channel: dto.channel, overridden: warnings.length > 0 } });
      return { id: r.id, ...code };
    });
  }

  private async warnings(q: Queryable, patientId: string, items: ItemDto[]) {
    const { rows: facts } = await q.query(
      `SELECT label FROM patient_facts WHERE patient_id = $1 AND kind = 'allergy' AND ended_at IS NULL`, [patientId]);
    const openRx = (await this.list(q, patientId)).filter((r) => r.status === 'open' || r.status === 'waiting');
    return items.flatMap((item) => [
      ...allergyConflicts(item.drug, facts.map((f) => f.label)).map((allergy) => ({ type: 'allergy', drug: item.drug, allergy })),
      ...openRx.filter((r) => r.items.some((i: ItemDto) => drugKey(i.drug) === drugKey(item.drug)))
        .map((r) => ({ type: 'duplicate', drug: item.drug, number: r.number, doctor: r.doctor.name })),
    ]);
  }

  /** كاتب الوصفة يديرها دائمًا؛ وغيره يحتاج إلى ملف مفتوح */
  private async lockForDoctor(q: Queryable, actor: Actor, id: string) {
    const { rows: [r] } = await q.query(
      'SELECT id, patient_id, membership_id, stopped_at FROM prescriptions WHERE id = $1 FOR UPDATE', [id]);
    if (!r) throw new NotFoundException('الوصفة غير موجودة');
    if (r.membership_id !== actor.membership!.id) {
      await this.access.assertOpen(q, actor, r.patient_id).catch(() => { throw new NotFoundException('الوصفة غير موجودة'); });
    }
    if (r.stopped_at) throw new ConflictException('الوصفة موقوفة');
    const [full] = await this.load(q, 'r.id = $1', [id]);
    return { patientId: r.patient_id as string, rx: this.view(full) };
  }

  stop(actor: Actor, id: string, reason: string) {
    return this.db.tx(async (c) => {
      const { patientId } = await this.lockForDoctor(c, actor, id);
      await c.query('UPDATE prescriptions SET stopped_at = now(), stopped_by = $2, stop_reason = $3 WHERE id = $1',
        [id, actor.membership!.id, reason]);
      await audit(c, actor, { action: 'prescription.stop', targetType: 'patient', targetId: patientId, detail: { prescriptionId: id } });
    });
  }

  /** طباعة الورقة أو إعادتها إلى التطبيق. الرقم والرمز القديمان يُلغيان، والحصص تبقى كما هي. */
  reissue(actor: Actor, id: string, channel: Channel) {
    return this.db.tx(async (c) => {
      const { patientId, rx } = await this.lockForDoctor(c, actor, id);
      if (rx.status === 'finished') throw new ConflictException('انتهت هذه الوصفة');
      const code = await this.issueCode(c, id, channel);
      await audit(c, actor, { action: `prescription.${channel}`, targetType: 'patient', targetId: patientId, detail: { prescriptionId: id } });
      return { ...code, doctor: rx.doctor, items: rx.items, shares: rx.shares, reviewBefore: rx.reviewBefore };
    });
  }

  /** ضاع الدواء أو سيسافر المريض: الطبيب يفتح الحصة التالية الآن */
  release(actor: Actor, id: string, reason: string) {
    return this.db.tx(async (c) => {
      const { patientId, rx } = await this.lockForDoctor(c, actor, id);
      if (rx.dispensable) throw new ConflictException('الحصة الحالية مفتوحة ولم تُصرف بعد');
      const next = rx.shares.find((s) => s.status === 'upcoming');
      if (!next) throw new ConflictException('لا توجد حصة قادمة');
      await c.query('INSERT INTO early_releases (prescription_id, share_no, released_on, membership_id, reason) VALUES ($1,$2,$3,$4,$5)',
        [id, next.no, clock.today(), actor.membership!.id, reason]);
      await audit(c, actor, { action: 'prescription.early_release', targetType: 'patient', targetId: patientId,
        detail: { prescriptionId: id, shareNo: next.no } });
      return { shareNo: next.no };
    });
  }

  // ---------- الصرف ----------

  private async resolve(q: Queryable, code: string) {
    const token = tokenOf(code);
    const number = code.trim().toUpperCase();
    if (!token && !/^RX-\d{8}$/.test(number)) throw new BadRequestException('رمز الوصفة غير صحيح');
    const { rows: [k] } = token
      ? await q.query('SELECT prescription_id, channel, active FROM prescription_codes WHERE token_hash = $1', [hashToken(token)])
      : await q.query('SELECT prescription_id, channel, active FROM prescription_codes WHERE number = $1', [number]);
    if (!k) throw new NotFoundException('لا توجد وصفة بهذا الرمز. لا تصرف الدواء');
    if (!k.active) throw new ConflictException({ code: 'replaced', message: 'أُلغي هذا الرمز وصدرت نسخة أخرى. لا تصرف الدواء' });
    return k as { prescription_id: string; channel: Channel };
  }

  async check(actor: Actor, code: string) {
    return this.db.tx(async (c) => {
      const k = await this.resolve(c, code);
      const [r] = await this.load(c, 'r.id = $1', [k.prescription_id]);
      const v = this.view(r);
      const { rows: [p] } = await c.query(
        `SELECT full_name AS "fullName", extract(year FROM age(birth_date))::int AS age,
           coalesce((SELECT json_agg(label) FROM patient_facts WHERE patient_id = p.id AND kind = 'allergy' AND ended_at IS NULL), '[]') AS allergies
         FROM patients p WHERE id = $1`, [r.patient_id]);
      await audit(c, actor, { action: 'prescription.check', targetType: 'patient', targetId: r.patient_id, detail: { prescriptionId: r.id } });
      // لا تشخيص ولا سبب تجاوز هنا
      return {
        number: v.number, channel: v.channel, status: v.status, dispensable: v.dispensable, doctor: v.doctor, patient: p,
        totalShares: v.shares.length, current: v.current, nextOpens: v.nextOpens, lastGiven: v.given.at(-1) ?? null,
      };
    });
  }

  /** مكان واحد يُنقص منه الرصيد، خلف قفل على الوصفة */
  private async give(
    q: Queryable, id: string, dto: DispenseDto, by: { membershipId?: string; name: string; phone?: string },
  ) {
    await q.query('SELECT 1 FROM prescriptions WHERE id = $1 FOR UPDATE', [id]);
    // بعد القفل: ربما أُلغي الرمز في أثناء الانتظار
    await this.resolve(q, dto.code);
    const { rows: before } = await q.query('SELECT 1 FROM dispensations WHERE prescription_id = $1 AND request_id = $2', [id, dto.requestId]);
    const read = async () => this.view((await this.load(q, 'r.id = $1', [id]))[0]);
    const v = await read();
    if (before.length) return { repeated: true, view: v };
    if (!v.dispensable || !v.current) {
      throw new ConflictException({ code: v.status, message: 'لا توجد حصة تُصرف الآن', nextOpens: v.nextOpens });
    }
    if (v.current.no !== dto.shareNo) throw new ConflictException('تغيّرت الحصة المفتوحة. تحقق من الوصفة من جديد');
    for (const g of dto.items) {
      const item = v.current.items.find((i: any) => i.id === g.itemId);
      if (!item) throw new BadRequestException('الدواء ليس في هذه الوصفة');
      if (g.quantity > item.remaining) throw new ConflictException({ code: 'too_many', message: 'الكمية أكبر من الباقي', remaining: item.remaining });
      await q.query(
        `INSERT INTO dispensations (prescription_id, item_id, share_no, quantity, request_id, membership_id, pharmacy_name, pharmacy_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, g.itemId, v.current.no, g.quantity, dto.requestId, by.membershipId, by.name, by.phone]);
    }
    return { repeated: false, view: await read() };
  }

  async dispense(actor: Actor, dto: DispenseDto) {
    return this.db.tx(async (c) => {
      const k = await this.resolve(c, dto.code);
      if (k.channel === 'paper' && !dto.paperStamped) throw new BadRequestException('اختم خانة الحصة على الورقة الأصلية أولًا');
      const { rows: [f] } = await c.query('SELECT name FROM facilities WHERE id = $1', [actor.membership!.facilityId]);
      const { repeated, view } = await this.give(c, k.prescription_id, dto, { membershipId: actor.membership!.id, name: f.name });
      if (!repeated) await this.auditGive(c, actor, k.prescription_id, view.current?.no);
      return { status: view.status, current: view.current, nextOpens: view.nextOpens };
    });
  }

  private async auditGive(q: Queryable, actor: Actor | null, id: string, shareNo?: number) {
    const { rows: [r] } = await q.query('SELECT patient_id FROM prescriptions WHERE id = $1', [id]);
    await audit(q, actor, { action: actor ? 'prescription.dispense' : 'prescription.dispense_public', targetType: 'patient',
      targetId: r.patient_id, detail: { prescriptionId: id, shareNo } });
  }

  // ---------- صيدلية غير مسجلة: ورقة فقط، وبالرمز الطويل فقط ----------

  private async resolvePublic(q: Queryable, code: string) {
    if (!tokenOf(code)) throw new BadRequestException('امسح رمز QR الموجود على الورقة');
    const k = await this.resolve(q, code);
    if (k.channel !== 'paper') {
      throw new ForbiddenException('هذه وصفة على التطبيق. تصرفها صيدلية مسجلة، أو يطبعها الطبيب على الورق');
    }
    return k.prescription_id;
  }

  async publicCheck(code: string) {
    const id = await this.resolvePublic(this.db.pool, code);
    const [r] = await this.load(this.db.pool, 'r.id = $1', [id]);
    const v = this.view(r);
    return {
      number: v.number, status: v.status, dispensable: v.dispensable, doctor: v.doctor.name, totalShares: v.shares.length,
      current: v.current, nextOpens: v.nextOpens,
    };
  }

  async publicSendCode(code: string) {
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const id = randomUUID();
    const patientId = await this.db.tx(async (c) => {
      const rxId = await this.resolvePublic(c, code);
      const { rows: [r] } = await c.query('SELECT patient_id FROM prescriptions WHERE id = $1 FOR UPDATE', [rxId]);
      const { rows: [n] } = await c.query(
        `SELECT count(*)::int AS day, coalesce(max(created_at) > now() - interval '60 seconds', false) AS too_soon
         FROM dispense_codes WHERE prescription_id = $1 AND created_at > now() - interval '1 day'`, [rxId]);
      if (n.too_soon || n.day >= 5) throw new HttpException('انتظر قبل طلب رمز جديد', 429);
      await c.query('UPDATE dispense_codes SET consumed_at = now() WHERE prescription_id = $1 AND consumed_at IS NULL', [rxId]);
      await c.query(
        `INSERT INTO dispense_codes (id, prescription_id, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`,
        [id, rxId, hashOtp(id, otp)]);
      return r.patient_id as string;
    });
    const sent = await this.access.notify(patientId, `رمز صرف الوصفة: ${otp}. أعطه للصيدلي عند استلام الدواء فقط.`);
    if (!sent) throw new ServiceUnavailableException('تعذر إرسال الرسالة إلى المريض');
  }

  async publicDispense(dto: PublicDispenseDto) {
    if (!dto.paperStamped) throw new BadRequestException('اختم خانة الحصة على الورقة الأصلية أولًا');
    const rxId = await this.resolvePublic(this.db.pool, dto.code);
    const done = await this.db.one('SELECT 1 FROM dispensations WHERE prescription_id = $1 AND request_id = $2 AND membership_id IS NULL',
      [rxId, dto.requestId]);
    if (done) {
      const v = this.view((await this.load(this.db.pool, 'r.id = $1', [rxId]))[0]);
      return { status: v.status, nextOpens: v.nextOpens };
    }
    // تُحسب المحاولة قبل المقارنة، خارج معاملة الصرف حتى لا يلغيها الفشل
    const otp = await this.db.one(
      `UPDATE dispense_codes SET attempts = attempts + 1 WHERE prescription_id = $1 AND consumed_at IS NULL
       AND expires_at > now() AND attempts < 5 RETURNING id, code_hash`, [rxId]);
    if (!otp || !sameBytes(otp.code_hash, hashOtp(otp.id, dto.patientCode))) throw new UnauthorizedException('رمز المريض غير صحيح');
    return this.db.tx(async (c) => {
      const { view } = await this.give(c, rxId, dto, { name: dto.pharmacyName, phone: dto.pharmacyPhone });
      const used = await c.query('UPDATE dispense_codes SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL', [otp.id]);
      if (!used.rowCount) throw new UnauthorizedException('رمز المريض غير صحيح');
      await this.auditGive(c, null, rxId, dto.shareNo);
      return { status: view.status, nextOpens: view.nextOpens };
    });
  }

  // ---------- التذكير ----------

  /** يُشغَّل مرة كل يوم. لا يذكر اسم الدواء في الرسالة. */
  async remind(): Promise<number> {
    let sent = 0;
    const rows = await this.load(this.db.pool, 'r.stopped_at IS NULL AND r.shares > 1', []);
    for (const r of rows) {
      const v = this.view(r);
      if (!v.dispensable || !v.current || v.current.no === 1) continue;
      const claimed = await this.db.one(
        'INSERT INTO share_reminders (prescription_id, share_no) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING share_no',
        [v.id, v.current.no]);
      if (!claimed) continue;
      const ok = await this.access.notify(r.patient_id,
        `حصة دوائك الجديدة مفتوحة الآن، وموعدها ${v.current.due}. ابحث عن الدواء قبل أن ينتهي ما عندك.`);
      if (ok) sent++;
      else await this.db.all('DELETE FROM share_reminders WHERE prescription_id = $1 AND share_no = $2', [v.id, v.current.no]);
    }
    return sent;
  }
}

@ApiTags('الوصفات')
@Controller()
export class PrescriptionsController {
  constructor(private readonly rx: PrescriptionsService) {}

  @Member('prescription.write') @Post('records/:patientId/prescriptions')
  prescribe(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Body() dto: PrescribeDto) {
    return this.rx.prescribe(a, p, dto);
  }

  @Member('prescription.write') @HttpCode(204) @Post('prescriptions/:id/stop')
  stop(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.rx.stop(a, id, dto.reason); }

  @Member('prescription.write') @Post('prescriptions/:id/reissue')
  reissue(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChannelDto) {
    return this.rx.reissue(a, id, dto.channel);
  }

  @Member('prescription.write') @Post('prescriptions/:id/release')
  release(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.rx.release(a, id, dto.reason); }

  @SignedIn() @Get('patients/:id/prescriptions')
  own(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.rx.forGuardian(a, id); }

  @Member('prescription.dispense') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @HttpCode(200) @Post('pharmacy/check')
  check(@CurrentActor() a: Actor, @Body() dto: CheckDto) { return this.rx.check(a, dto.code); }

  @Member('prescription.dispense') @HttpCode(200) @Post('pharmacy/dispense')
  dispense(@CurrentActor() a: Actor, @Body() dto: DispenseDto) { return this.rx.dispense(a, dto); }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @HttpCode(200) @Post('public/prescriptions/check')
  publicCheck(@Body() dto: CheckDto) { return this.rx.publicCheck(dto.code); }

  @Public() @Throttle({ default: { limit: 10, ttl: 600_000 } }) @HttpCode(204) @Post('public/prescriptions/code')
  publicCode(@Body() dto: CheckDto) { return this.rx.publicSendCode(dto.code); }

  @Public() @Throttle({ default: { limit: 30, ttl: 600_000 } }) @HttpCode(200) @Post('public/prescriptions/dispense')
  publicDispense(@Body() dto: PublicDispenseDto) { return this.rx.publicDispense(dto); }
}
