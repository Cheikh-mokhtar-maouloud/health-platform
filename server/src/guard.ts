import {
  applyDecorators, CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { hashToken } from './crypto';
import { Db } from './db';
import { Permission, permissionsOf, Role } from './permissions';

export interface Membership {
  id: string;
  role: Role;
  facilityId: string | null;
  permissions: Permission[];
}

export interface Actor {
  userId: string;
  sessionId: string;
  strong: boolean;
  ip: string;
  membership?: Membership;
}

type Access = { kind: 'public' } | { kind: 'user' } | { kind: 'member'; permission?: Permission };
const ACCESS = 'access';

/** مفتوح للجميع */
export const Public = () => SetMetadata(ACCESS, { kind: 'public' } satisfies Access);
/** أي مستخدم سجّل دخوله */
export const SignedIn = () =>
  applyDecorators(SetMetadata(ACCESS, { kind: 'user' } satisfies Access), ApiBearerAuth());
/** عضو مفعّل، بتحقق ثانٍ، وله الصلاحية المطلوبة */
export const Member = (permission?: Permission) =>
  applyDecorators(
    SetMetadata(ACCESS, { kind: 'member', permission } satisfies Access),
    ApiBearerAuth(),
    ApiHeader({ name: 'x-membership-id', required: true }),
  );

export const CurrentActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest().actor,
);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS, [ctx.getHandler(), ctx.getClass()]);
    // مسار نُسي تحديد صلاحيته يبقى مغلقًا
    if (!access) throw new ForbiddenException('المسار مغلق');
    if (access.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<Request & { actor: Actor }>();
    // تطبيق الهاتف يرسل Bearer، والمتصفح يرسل ملف ارتباط لا تقرؤه الصفحة
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
      ?? /(?:^|;\s*)sid=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
    const session = token && (await this.db.one(
      `SELECT id, user_id, coalesce(strong_until > now(), false) AS strong FROM sessions
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [hashToken(token)],
    ));
    if (!session) throw new UnauthorizedException('سجّل الدخول أولًا');
    req.actor = { userId: session.user_id, sessionId: session.id, strong: session.strong, ip: req.ip ?? '' };
    if (access.kind === 'user') return true;

    if (!session.strong) throw new ForbiddenException('أدخل رمز تطبيق المصادقة أولًا');
    const id = req.headers['x-membership-id'];
    // تُقرأ العضوية عند كل طلب، فيسري الإيقاف فورًا
    const m = isUUID(id) && (await this.db.one(
      `SELECT m.id, m.role, m.facility_id, m.is_owner FROM memberships m
       LEFT JOIN facilities f ON f.id = m.facility_id
       WHERE m.id = $1 AND m.user_id = $2 AND m.status = 'active' AND (m.role = 'admin' OR f.status = 'active')`,
      [id, session.user_id],
    ));
    if (!m) throw new ForbiddenException('لا توجد عضوية مفعّلة');
    const permissions = permissionsOf(m.role, m.is_owner);
    if (access.permission && !permissions.includes(access.permission)) {
      throw new ForbiddenException('ليست لديك هذه الصلاحية');
    }
    req.actor.membership = { id: m.id, role: m.role, facilityId: m.facility_id, permissions };
    return true;
  }
}
