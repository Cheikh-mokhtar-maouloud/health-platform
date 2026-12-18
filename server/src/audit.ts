import type { Queryable } from './db';
import type { Actor } from './guard';

export interface AuditEntry {
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
}

/** يُستدعى داخل المعاملة نفسها: إن فشل التسجيل فشلت العملية. */
export async function audit(q: Queryable, actor: Pick<Actor, 'userId' | 'ip' | 'membership'> | null, e: AuditEntry) {
  await q.query(
    `INSERT INTO audit_log (actor_id, membership_id, action, target_type, target_id, detail, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [actor?.userId, actor?.membership?.id, e.action, e.targetType, e.targetId, e.detail ?? {}, actor?.ip],
  );
}
