import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param,
  ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDefined, IsIn, IsInt, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { audit } from './audit';
import { Db, isDuplicate } from './db';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { FACILITY_ROLES, FacilityType, needsLicense, Role } from './permissions';
import { IsPhone, Text } from './phone';

const PROFESSIONS = ['doctor', 'pharmacist', 'lab_tech'] as const;

class FacilityDto {
  @IsIn(['clinic', 'pharmacy', 'lab']) type: FacilityType;
  @Text(160) name: string;
  @Text(80) area: string;
  @Text(60) licenseNo: string;
}
class ApplyDto {
  @IsIn(PROFESSIONS) role: (typeof PROFESSIONS)[number];
  @Text(120) displayName: string;
  @Text(60) licenseNo: string;
  @IsOptional() @Text(80) specialty?: string;
  @IsDefined() @Type(() => FacilityDto) @ValidateNested() facility: FacilityDto;
}
class AddStaffDto {
  @IsPhone() phone: string;
  @IsIn([...PROFESSIONS, 'secretary']) role: Exclude<Role, 'admin'>;
  @Text(120) displayName: string;
  @IsOptional() @Text(60) licenseNo?: string;
  @IsOptional() @Text(80) specialty?: string;
}
class AuditQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit = 50;
}

@Injectable()
export class MembersService {
  constructor(private readonly db: Db) {}

  /** طبيب أو صيدلي أو مختبر يطلب فتح منشأته */
  apply(actor: Actor, dto: ApplyDto) {
    if (!FACILITY_ROLES[dto.facility.type].includes(dto.role)) {
      throw new BadRequestException('المهنة لا تناسب نوع المنشأة');
    }
    return this.db.tx(async (c) => {
      await c.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [actor.userId]);
      const { rows: [{ n }] } = await c.query(
        `SELECT count(*)::int AS n FROM memberships WHERE user_id = $1 AND status = 'pending'`, [actor.userId]);
      if (n >= 3) throw new ConflictException('لديك طلبات لم تُراجع بعد');
      const f = dto.facility;
      const { rows: [facility] } = await c.query(
        'INSERT INTO facilities (type, name, area, license_no) VALUES ($1,$2,$3,$4) RETURNING id',
        [f.type, f.name, f.area, f.licenseNo]);
      const { rows: [m] } = await c.query(
        `INSERT INTO memberships (user_id, facility_id, role, display_name, license_no, specialty, is_owner)
         VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING id, status`,
        [actor.userId, facility.id, dto.role, dto.displayName, dto.licenseNo, dto.specialty]);
      await audit(c, actor, { action: 'membership.apply', targetType: 'membership', targetId: m.id });
      return m;
    });
  }

  listStaff(actor: Actor) {
    return this.db.all(
      `SELECT id, role, display_name AS "displayName", license_no AS "licenseNo", specialty, is_owner AS "isOwner", status
       FROM memberships WHERE facility_id = $1 ORDER BY created_at`, [actor.membership!.facilityId]);
  }

  addStaff(actor: Actor, dto: AddStaffDto) {
    const license = needsLicense(dto.role);
    if (license && !dto.licenseNo) throw new BadRequestException('رقم الترخيص مطلوب');
    return this.db.tx(async (c) => {
      const { rows: [f] } = await c.query('SELECT type FROM facilities WHERE id = $1', [actor.membership!.facilityId]);
      if (!FACILITY_ROLES[f.type as FacilityType].includes(dto.role)) {
        throw new BadRequestException('هذا الدور لا يناسب نوع المنشأة');
      }
      await c.query('INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO NOTHING', [dto.phone]);
      const { rows: [u] } = await c.query('SELECT id FROM users WHERE phone = $1', [dto.phone]);
      // السكرتيرة تُفعَّل مباشرة؛ أما المهني فتراجع الإدارة ترخيصه
      const { rows: [m] } = await c.query(
        `INSERT INTO memberships (user_id, facility_id, role, display_name, license_no, specialty, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id, facility_id, role) DO UPDATE SET status = EXCLUDED.status,
           display_name = EXCLUDED.display_name, license_no = EXCLUDED.license_no, specialty = EXCLUDED.specialty
         WHERE memberships.status IN ('suspended','rejected') AND NOT memberships.is_owner AND NOT memberships.admin_blocked
         RETURNING id, status`,
        [u.id, actor.membership!.facilityId, dto.role, dto.displayName, license ? dto.licenseNo : null, dto.specialty,
          license ? 'pending' : 'active']);
      if (!m) throw new ConflictException('هذا الشخص مضاف من قبل');
      await audit(c, actor, { action: 'staff.add', targetType: 'membership', targetId: m.id, detail: { role: dto.role } });
      return m;
    });
  }

  removeStaff(actor: Actor, id: string) {
    return this.db.tx(async (c) => {
      const { rowCount } = await c.query(
        `UPDATE memberships SET status = 'suspended'
         WHERE id = $1 AND facility_id = $2 AND NOT is_owner AND status IN ('active','pending')`,
        [id, actor.membership!.facilityId]);
      if (!rowCount) throw new NotFoundException('العضو غير موجود');
      await audit(c, actor, { action: 'staff.suspend', targetType: 'membership', targetId: id });
    });
  }

  applications() {
    return this.db.all(
      `SELECT m.id, m.user_id AS "userId", m.role, m.display_name AS "displayName", m.license_no AS "licenseNo",
         m.specialty, m.created_at AS "createdAt", u.phone,
         json_build_object('name', f.name, 'type', f.type, 'area', f.area, 'licenseNo', f.license_no, 'status', f.status) AS facility
       FROM memberships m JOIN users u ON u.id = m.user_id JOIN facilities f ON f.id = m.facility_id
       WHERE m.status = 'pending' ORDER BY m.created_at`);
  }

  active() {
    return this.db.all(
      `SELECT m.id, m.user_id AS "userId", m.role, m.display_name AS "displayName", m.license_no AS "licenseNo", m.status, u.phone, f.name AS facility, f.area
       FROM memberships m JOIN users u ON u.id = m.user_id JOIN facilities f ON f.id = m.facility_id
       WHERE m.status IN ('active','suspended') ORDER BY m.status, m.display_name LIMIT 500`);
  }

  async review(actor: Actor, id: string, decision: 'active' | 'rejected') {
    try {
      await this.db.tx(async (c) => {
        const { rows: [m] } = await c.query(
          `UPDATE memberships SET status = $2, reviewed_by = $3, reviewed_at = now()
           WHERE id = $1 AND status = 'pending' AND user_id <> $3 RETURNING facility_id, is_owner`,
          [id, decision, actor.userId]);
        if (!m) throw new NotFoundException('لا يوجد طلب معلّق يمكنك مراجعته');
        if (m.is_owner) {
          await c.query(`UPDATE facilities SET status = $2 WHERE id = $1 AND status = 'pending'`, [m.facility_id, decision]);
        }
        await audit(c, actor, { action: `membership.${decision}`, targetType: 'membership', targetId: id });
      });
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException('ترخيص هذه المنشأة مفعّل لمنشأة أخرى');
      throw e;
    }
  }

  suspend(actor: Actor, id: string) {
    return this.db.tx(async (c) => {
      const { rowCount } = await c.query(
        `UPDATE memberships SET status = 'suspended', admin_blocked = true WHERE id = $1 AND status = 'active' AND user_id <> $2`,
        [id, actor.userId]);
      if (!rowCount) throw new NotFoundException('لا توجد عضوية يمكنك إيقافها');
      await audit(c, actor, { action: 'membership.suspend', targetType: 'membership', targetId: id });
    });
  }

  /** عند ضياع الهاتف. تتأكد الإدارة من هوية الشخص قبل ذلك. */
  resetTotp(actor: Actor, userId: string) {
    return this.db.tx(async (c) => {
      const { rowCount } = await c.query(
        `UPDATE users SET totp_secret = NULL, totp_confirmed_at = NULL, totp_fails = 0, totp_locked_until = NULL
         WHERE id = $1 AND id <> $2`, [userId, actor.userId]);
      if (!rowCount) throw new NotFoundException('المستخدم غير موجود');
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await audit(c, actor, { action: 'auth.totp_reset', targetType: 'user', targetId: userId });
    });
  }

  auditLog(q: AuditQuery) {
    return this.db.all(
      `SELECT id, at, actor_id AS "actorId", membership_id AS "membershipId", action, target_type AS "targetType",
         target_id AS "targetId", detail, ip FROM audit_log WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`,
      [q.before, q.limit]);
  }
}

@ApiTags('المهنيون والموظفون')
@Controller()
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @SignedIn() @Post('professionals/apply')
  apply(@CurrentActor() a: Actor, @Body() dto: ApplyDto) { return this.members.apply(a, dto); }

  @Member('staff.manage') @Get('staff')
  staff(@CurrentActor() a: Actor) { return this.members.listStaff(a); }

  @Member('staff.manage') @Post('staff')
  add(@CurrentActor() a: Actor, @Body() dto: AddStaffDto) { return this.members.addStaff(a, dto); }

  @Member('staff.manage') @HttpCode(204) @Delete('staff/:id')
  remove(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.members.removeStaff(a, id); }
}

@ApiTags('الإدارة')
@Controller('admin')
export class AdminController {
  constructor(private readonly members: MembersService) {}

  @Member('membership.review') @Get('applications')
  list() { return this.members.applications(); }

  @Member('membership.review') @Get('members')
  active() { return this.members.active(); }

  @Member('membership.review') @HttpCode(204) @Post('memberships/:id/approve')
  approve(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.members.review(a, id, 'active'); }

  @Member('membership.review') @HttpCode(204) @Post('memberships/:id/reject')
  reject(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.members.review(a, id, 'rejected'); }

  @Member('membership.review') @HttpCode(204) @Post('memberships/:id/suspend')
  suspend(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.members.suspend(a, id); }

  @Member('totp.reset') @HttpCode(204) @Post('users/:id/totp/reset')
  reset(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.members.resetTotp(a, id); }

  @Member('audit.read') @Get('audit')
  audit(@Query() q: AuditQuery) { return this.members.auditLog(q); }
}
