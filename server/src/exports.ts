import {
  Body, Controller, Get, HttpCode, HttpException, Injectable, NotFoundException, Param, ParseUUIDPipe, Post,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsOptional, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { AccessService } from './access';
import { audit } from './audit';
import { config } from './config';
import { hashOtp, hashToken, newOtp, newToken, sameBytes } from './crypto';
import { Db } from './db';
import { Actor, CurrentActor, Public, SignedIn } from './guard';
import { RecordsService } from './records';
import { SmsSender } from './sms';

class ExportDto {
  @Matches(/^\d{6}$/) code: string;
  /** رابط مؤقت لطبيب خارج المنصة، بدل الملف */
  @IsOptional() @IsBoolean() link?: boolean;
}
class TokenDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) token: string;
}

@Injectable()
export class ExportsService {
  constructor(
    private readonly db: Db, private readonly access: AccessService, private readonly records: RecordsService, private readonly sms: SmsSender,
  ) {}

  async sendCode(actor: Actor, patientId: string) {
    const id = randomUUID();
    const code = newOtp();
    const phone = await this.db.tx(async (c) => {
      await this.access.assertGuardian(c, actor, patientId);
      const { rows: [u] } = await c.query('SELECT phone FROM users WHERE id = $1 FOR UPDATE', [actor.userId]);
      const { rows: [n] } = await c.query(
        `SELECT count(*)::int AS hour, coalesce(max(created_at) > now() - interval '30 seconds', false) AS too_soon
         FROM export_codes WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [actor.userId]);
      if (n.too_soon || n.hour >= 8) throw new HttpException('انتظر قبل طلب رمز جديد', 429);
      await c.query('UPDATE export_codes SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL', [actor.userId]);
      await c.query(
        `INSERT INTO export_codes (id, user_id, patient_id, code_hash, expires_at) VALUES ($1,$2,$3,$4, now() + interval '10 minutes')`,
        [id, actor.userId, patientId, hashOtp(id, code)]);
      return u.phone as string;
    });
    try {
      await this.sms.send(phone, `رمز تنزيل الملف الطبي: ${code}. لا تعطه لأي شخص.`);
    } catch {
      throw new ServiceUnavailableException('تعذر إرسال الرسالة');
    }
  }

  async export(actor: Actor, patientId: string, dto: ExportDto) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    const row = await this.db.one(
      `UPDATE export_codes SET attempts = attempts + 1 WHERE user_id = $1 AND patient_id = $2 AND consumed_at IS NULL
       AND expires_at > now() AND attempts < 5 RETURNING id, code_hash`, [actor.userId, patientId]);
    if (!row || !sameBytes(row.code_hash, hashOtp(row.id, dto.code))) throw new UnauthorizedException('الرمز غير صحيح أو انتهت مدته');
    const token = newToken();
    await this.db.tx(async (c) => {
      const used = await c.query('UPDATE export_codes SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL', [row.id]);
      if (!used.rowCount) throw new UnauthorizedException('الرمز غير صحيح أو انتهت مدته');
      if (dto.link) {
        await c.query(`INSERT INTO share_links (patient_id, token_hash, created_by, expires_at) VALUES ($1,$2,$3, now() + interval '24 hours')`,
          [patientId, hashToken(token), actor.userId]);
      }
      await audit(c, actor, { action: dto.link ? 'record.share' : 'record.export', targetType: 'patient', targetId: patientId });
    });
    if (dto.link) return { url: `${config.publicUrl}/#share-${token}` };
    return { record: await this.records.forGuardian(actor, patientId) };
  }

  async links(actor: Actor, patientId: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    return this.db.all(
      `SELECT id, expires_at AS "expiresAt", views FROM share_links WHERE patient_id = $1 AND closed_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`, [patientId]);
  }

  async closeLink(actor: Actor, patientId: string, id: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    const r = await this.db.one('UPDATE share_links SET closed_at = now() WHERE id = $1 AND patient_id = $2 AND closed_at IS NULL RETURNING id', [id, patientId]);
    if (!r) throw new NotFoundException('غير موجود');
  }

  async shared(token: string, ip: string) {
    const link = await this.db.one(
      `UPDATE share_links SET views = views + 1 WHERE token_hash = $1 AND closed_at IS NULL AND expires_at > now()
       RETURNING patient_id, created_by, expires_at AS "expiresAt"`, [hashToken(token)]);
    if (!link) throw new NotFoundException('انتهى هذا الرابط أو أغلقه المريض');
    await audit(this.db.pool, null, { action: 'record.shared_view', targetType: 'patient', targetId: link.patient_id, detail: { ip } });
    const record = await this.records.forGuardian({ userId: link.created_by } as Actor, link.patient_id);
    // رموز الصرف لا تخرج مع الرابط
    return { expiresAt: link.expiresAt, record: { ...record, prescriptions: record.prescriptions.map(({ qr, number, ...p }) => p) } };
  }
}

@ApiTags('تنزيل الملف')
@Controller()
export class ExportsController {
  constructor(private readonly exports_: ExportsService) {}

  @SignedIn() @HttpCode(204) @Post('patients/:id/export/code')
  code(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.exports_.sendCode(a, id); }
  @SignedIn() @HttpCode(200) @Post('patients/:id/export')
  export(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExportDto) { return this.exports_.export(a, id, dto); }
  @SignedIn() @Get('patients/:id/links')
  links(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.exports_.links(a, id); }
  @SignedIn() @HttpCode(204) @Post('patients/:id/links/:linkId/close')
  close(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Param('linkId', ParseUUIDPipe) l: string) { return this.exports_.closeLink(a, id, l); }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @HttpCode(200) @Post('public/shared')
  shared(@Body() dto: TokenDto) { return this.exports_.shared(dto.token, ''); }
}
