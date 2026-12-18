import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Injectable,
  Ip, Patch, Post, Res, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { audit } from './audit';
import { config } from './config';
import { base32, decrypt, encrypt, hashOtp, hashToken, matchTotp, newOtp, newToken, sameBytes } from './crypto';
import { Db } from './db';
import { Actor, CurrentActor, Member, Public, SignedIn } from './guard';
import { permissionsOf } from './permissions';
import { IsPhone, Text } from './phone';
import { SmsSender } from './sms';

const MAX_TRIES = 5;

/** SameSite=Strict يمنع المواقع الأخرى من استعمال الجلسة */
export const setSessionCookie = (res: Response, token: string) =>
  res.cookie('sid', token, { httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: 30 * 24 * 3600_000 });

class RequestOtpDto {
  @IsPhone() phone: string;
}
class VerifyOtpDto {
  @IsUUID() challengeId: string;
  @Matches(/^\d{6}$/) code: string;
}
class TotpDto {
  @Matches(/^\d{6}$/) code: string;
}
class NameDto {
  @Text(120) fullName: string;
}

@Injectable()
export class AuthService {
  constructor(private readonly db: Db, private readonly sms: SmsSender) {}

  async requestOtp(phone: string) {
    const id = randomUUID();
    const code = newOtp();
    await this.db.tx(async (c) => {
      // قفل لكل رقم، حتى لا تتجاوز طلبات متزامنة الحد
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
      await c.query(`DELETE FROM otp_challenges WHERE phone = $1 AND created_at < now() - interval '1 day'`, [phone]);
      const { rows: [recent] } = await c.query(
        `SELECT count(*)::int AS n, coalesce(max(created_at) > now() - interval '60 seconds', false) AS too_soon
         FROM otp_challenges WHERE phone = $1 AND created_at > now() - interval '1 hour'`, [phone]);
      if (recent.too_soon || recent.n >= 5) throw new HttpException('انتظر قليلًا قبل طلب رمز جديد', 429);
      // الرمز الجديد يلغي ما قبله
      await c.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone = $1 AND consumed_at IS NULL', [phone]);
      await c.query(
        `INSERT INTO otp_challenges (id, phone, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval '5 minutes')`,
        [id, phone, hashOtp(id, code)]);
    });
    try {
      await this.sms.send(phone, `رمز الدخول: ${code}. لا تعطه لأي شخص.`);
    } catch {
      throw new ServiceUnavailableException('تعذر إرسال الرسالة');
    }
    return { challengeId: id };
  }

  async verifyOtp(challengeId: string, code: string, ip: string) {
    const wrong = () => new UnauthorizedException('الرمز غير صحيح أو انتهت مدته');
    // تُحسب المحاولة قبل المقارنة وفي خطوة واحدة
    const otp = await this.db.one(
      `UPDATE otp_challenges SET attempts = attempts + 1
       WHERE id = $1 AND consumed_at IS NULL AND expires_at > now() AND attempts < $2 RETURNING phone, code_hash`,
      [challengeId, MAX_TRIES]);
    if (!otp || !sameBytes(otp.code_hash, hashOtp(challengeId, code))) throw wrong();

    const token = newToken();
    await this.db.tx(async (c) => {
      const used = await c.query(
        'UPDATE otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL', [challengeId]);
      if (!used.rowCount) throw wrong();
      await c.query('INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO NOTHING', [otp.phone]);
      const { rows: [user] } = await c.query('SELECT id FROM users WHERE phone = $1', [otp.phone]);
      await c.query(
        `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '30 days')`,
        [user.id, hashToken(token)]);
      await audit(c, { userId: user.id, ip }, { action: 'auth.login' });
    });
    return { token };
  }

  async me(userId: string) {
    const user = await this.db.one(
      `SELECT id, phone, full_name AS "fullName", totp_confirmed_at IS NOT NULL AS "totpEnabled" FROM users WHERE id = $1`,
      [userId]);
    const rows = await this.db.all(
      `SELECT m.id, m.role, m.status, m.is_owner, m.display_name, f.id AS facility_id, f.name AS facility_name, f.type AS facility_type
       FROM memberships m LEFT JOIN facilities f ON f.id = m.facility_id WHERE m.user_id = $1 ORDER BY m.created_at`,
      [userId]);
    return {
      ...user,
      memberships: rows.map((m) => ({
        id: m.id, role: m.role, status: m.status, isOwner: m.is_owner, displayName: m.display_name,
        facility: m.facility_id && { id: m.facility_id, name: m.facility_name, type: m.facility_type },
        permissions: m.status === 'active' ? permissionsOf(m.role, m.is_owner) : [],
      })),
    };
  }

  async enrollTotp(actor: Actor) {
    const secret = randomBytes(20);
    const user = await this.db.tx(async (c) => {
      const { rows: [u] } = await c.query('SELECT phone, totp_confirmed_at FROM users WHERE id = $1 FOR UPDATE', [actor.userId]);
      if (u.totp_confirmed_at) throw new ConflictException('تطبيق المصادقة مفعّل من قبل');
      const { rowCount } = await c.query(
        `SELECT 1 FROM memberships WHERE user_id = $1 AND status IN ('pending','active')`, [actor.userId]);
      if (!rowCount) throw new ForbiddenException('هذه الخطوة للمهنيين والإدارة فقط');
      await c.query('UPDATE users SET totp_secret = $2 WHERE id = $1', [actor.userId, encrypt(secret)]);
      await audit(c, actor, { action: 'auth.totp_enroll' });
      return u;
    });
    const key = base32(secret);
    const label = encodeURIComponent(`HealthPlatform:${user.phone}`);
    return { secret: key, uri: `otpauth://totp/${label}?secret=${key}&issuer=HealthPlatform` };
  }

  async verifyTotp(actor: Actor, code: string) {
    const outcome = await this.db.tx(async (c) => {
      const { rows: [u] } = await c.query(
        `SELECT totp_secret, totp_last_step, totp_fails, coalesce(totp_locked_until > now(), false) AS locked
         FROM users WHERE id = $1 FOR UPDATE`, [actor.userId]);
      if (!u.totp_secret) return 'missing';
      if (u.locked) return 'locked';
      const step = matchTotp(decrypt(u.totp_secret), code, Number(u.totp_last_step));
      if (step === null) {
        const lock = u.totp_fails + 1 >= MAX_TRIES;
        await c.query(
          `UPDATE users SET totp_fails = $2, totp_locked_until = CASE WHEN $3 THEN now() + interval '15 minutes' END WHERE id = $1`,
          [actor.userId, lock ? 0 : u.totp_fails + 1, lock]);
        await audit(c, actor, { action: lock ? 'auth.totp_locked' : 'auth.totp_failed' });
        return 'wrong';
      }
      await c.query(
        `UPDATE users SET totp_last_step = $2, totp_fails = 0, totp_locked_until = NULL,
           totp_confirmed_at = coalesce(totp_confirmed_at, now()) WHERE id = $1`, [actor.userId, step]);
      await c.query(`UPDATE sessions SET strong_until = now() + interval '12 hours' WHERE id = $1`, [actor.sessionId]);
      await audit(c, actor, { action: 'auth.totp_ok' });
      return 'ok';
    });
    if (outcome === 'missing') throw new BadRequestException('فعّل تطبيق المصادقة أولًا');
    if (outcome === 'locked') throw new HttpException('محاولات كثيرة. انتظر 15 دقيقة', 429);
    if (outcome === 'wrong') throw new UnauthorizedException('الرمز غير صحيح');
  }

  async logout(actor: Actor) {
    await this.db.tx(async (c) => {
      await c.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [actor.sessionId]);
      await audit(c, actor, { action: 'auth.logout' });
    });
  }

  async rename(actor: Actor, fullName: string) {
    await this.db.all('UPDATE users SET full_name = $2 WHERE id = $1', [actor.userId, fullName]);
    return this.me(actor.userId);
  }
}

@ApiTags('الدخول')
@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Throttle({ default: { limit: 20, ttl: 600_000 } }) @HttpCode(202)
  @Post('auth/otp/request')
  request(@Body() dto: RequestOtpDto) { return this.auth.requestOtp(dto.phone); }

  @Public() @Throttle({ default: { limit: 60, ttl: 600_000 } }) @HttpCode(200)
  @Post('auth/otp/verify')
  async verify(@Body() dto: VerifyOtpDto, @Ip() ip: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.verifyOtp(dto.challengeId, dto.code, ip);
    setSessionCookie(res, r.token);
    return r;
  }

  @SignedIn() @Post('auth/totp/enroll')
  enroll(@CurrentActor() actor: Actor) { return this.auth.enrollTotp(actor); }

  @SignedIn() @HttpCode(204) @Post('auth/totp/verify')
  totp(@CurrentActor() actor: Actor, @Body() dto: TotpDto) { return this.auth.verifyTotp(actor, dto.code); }

  @SignedIn() @HttpCode(204) @Post('auth/logout')
  async logout(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(actor);
    res.clearCookie('sid', { path: '/' });
  }

  @SignedIn() @Get('me')
  async me(@CurrentActor() actor: Actor) { return { ...(await this.auth.me(actor.userId)), strong: actor.strong }; }

  @SignedIn() @Patch('me')
  rename(@CurrentActor() actor: Actor, @Body() dto: NameDto) { return this.auth.rename(actor, dto.fullName); }

  /** صلاحيات العضوية المختارة الآن */
  @Member() @Get('me/access')
  access(@CurrentActor() actor: Actor) { return actor.membership; }
}
