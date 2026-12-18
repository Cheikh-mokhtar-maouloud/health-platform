import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ADMIN, base32, call, db, login, secrets, sms, start, stop, strong, totpCode, totpStep } from './helpers';

const DOCTOR = '+22220000002', SECRETARY = '+22220000003', PHARMA = '+22220000004';
let admin: { token: string; as: string };
let doctor: { token: string; as: string };

before(start);
after(stop);

test('TOTP matches the RFC 6238 vectors', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(totpCode(secret, totpStep(59_000)), '287082');
  assert.equal(totpCode(secret, totpStep(1111111109_000)), '081804');
  assert.equal(base32(secret), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
});

test('OTP: wrong codes lock the challenge, and a code works once', async () => {
  const phone = '+22230000001';
  const r = await call('POST', '/auth/otp/request', { body: { phone: '30 00 00 01' } });
  const good = sms.get(phone)!;
  const bad = good === '000000' ? '111111' : '000000';
  const verify = (challengeId: string, code: string) =>
    call('POST', '/auth/otp/verify', { body: { challengeId, code } }).then((x) => x.status);
  for (let i = 0; i < 5; i++) assert.equal(await verify(r.body.challengeId, bad), 401);
  assert.equal(await verify(r.body.challengeId, good), 401);
  assert.equal((await call('POST', '/auth/otp/request', { body: { phone } })).status, 429);

  const p2 = '+22230000002';
  const r2 = await call('POST', '/auth/otp/request', { body: { phone: p2 } });
  const results = await Promise.all([1, 2, 3].map(() => verify(r2.body.challengeId, sms.get(p2)!)));
  assert.deepEqual(results.sort(), [200, 401, 401]);
});

test('OTP: an expired code is refused, and parallel requests send one SMS', async () => {
  const phone = '+22230000003';
  const rs = await Promise.all([1, 2, 3].map(() => call('POST', '/auth/otp/request', { body: { phone } })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [202, 429, 429]);
  const id = rs.find((r) => r.status === 202)!.body.challengeId;
  await db.all(`UPDATE otp_challenges SET expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
  assert.equal((await call('POST', '/auth/otp/verify', { body: { challengeId: id, code: sms.get(phone) } })).status, 401);
});

test('sessions: no token, logout and expiry', async () => {
  assert.equal((await call('GET', '/me')).status, 401);
  const token = await login('+22230000004');
  assert.equal((await call('GET', '/me', { token })).status, 200);
  assert.equal((await call('POST', '/auth/logout', { token })).status, 204);
  assert.equal((await call('GET', '/me', { token })).status, 401);
  const t2 = await login('+22230000004');
  await db.all(`UPDATE sessions SET expires_at = now() WHERE revoked_at IS NULL`);
  assert.equal((await call('GET', '/me', { token: t2 })).status, 401);
});

test('family account: one person cannot see the files of another', async () => {
  const a = await login('+22230000005');
  const b = await login('+22230000006');
  const self = { fullName: 'مريم', birthDate: '1992-03-01', sex: 'female', relation: 'self' };
  const p = await call('POST', '/patients', { token: a, body: self });
  assert.equal(p.status, 201);
  assert.match(p.body.healthNo, /^MR-\d{8}$/);
  assert.equal(p.body.birthDate, '1992-03-01');
  assert.equal((await call('POST', '/patients', { token: a, body: self })).status, 409);
  assert.equal((await call('POST', '/patients', { token: a, body: { ...self, relation: 'child' } })).status, 201);
  assert.equal((await call('GET', '/patients', { token: a })).body.length, 2);
  assert.equal((await call('GET', `/patients/${p.body.id}`, { token: b })).status, 404);
  assert.deepEqual((await call('GET', '/patients', { token: b })).body, []);
  for (const bad of [{ birthDate: '2990-01-01' }, { birthDate: '2020-02-31' }, { sex: 'x' }, { extra: 1 }]) {
    assert.equal((await call('POST', '/patients', { token: b, body: { ...self, ...bad } })).status, 400);
  }
});

test('a patient cannot enable the professional second step', async () => {
  const token = await login('+22230000007');
  assert.equal((await call('POST', '/auth/totp/enroll', { token })).status, 403);
});

test('a doctor has no access before approval, then gets only doctor permissions', async () => {
  const weak = await login(ADMIN);
  const adminId = (await call('GET', '/me', { token: weak })).body.memberships[0].id;
  assert.equal((await call('GET', '/admin/applications', { token: weak, as: adminId })).status, 403);
  admin = await strong(ADMIN);

  const t = await login(DOCTOR);
  const apply = {
    role: 'doctor', displayName: 'د. عائشة', licenseNo: 'M-1', specialty: 'طب عام',
    facility: { type: 'clinic', name: 'عيادة', area: 'لكصر', licenseNo: 'C-1' },
  };
  assert.equal((await call('POST', '/professionals/apply', { token: t, body: { ...apply, role: 'pharmacist' } })).status, 400);
  assert.equal((await call('POST', '/professionals/apply', { token: t, body: { ...apply, role: 'admin' } })).status, 400);
  const m = await call('POST', '/professionals/apply', { token: t, body: apply });
  assert.equal(m.body.status, 'pending');
  doctor = await strong(DOCTOR);
  assert.equal((await call('GET', '/me/access', doctor)).status, 403);

  assert.equal((await call('GET', '/admin/applications', admin)).body.length, 1);
  assert.equal((await call('POST', `/admin/memberships/${doctor.as}/approve`, admin)).status, 204);
  const access = await call('GET', '/me/access', doctor);
  assert.ok(access.body.permissions.includes('record.read'));
  assert.equal((await call('GET', '/admin/applications', doctor)).status, 403);
  // عضوية شخص آخر لا تعمل
  assert.equal((await call('GET', '/me/access', { token: doctor.token, as: admin.as })).status, 403);
});

test('the secretary manages appointments only, and removal is immediate', async () => {
  const add = (body: object) => call('POST', '/staff', { ...doctor, body });
  assert.equal((await add({ phone: SECRETARY, role: 'pharmacist', displayName: 'س', licenseNo: '1' })).status, 400);
  assert.equal((await add({ phone: SECRETARY, role: 'doctor', displayName: 'س' })).status, 400);
  const s = await add({ phone: SECRETARY, role: 'secretary', displayName: 'سلمى' });
  assert.equal(s.body.status, 'active');
  assert.equal((await add({ phone: SECRETARY, role: 'secretary', displayName: 'سلمى' })).status, 409);
  const sec = await strong(SECRETARY);
  assert.deepEqual((await call('GET', '/me/access', sec)).body.permissions, ['appointment.manage']);
  assert.equal((await call('GET', '/staff', sec)).status, 403);
  assert.equal((await call('DELETE', `/staff/${doctor.as}`, doctor)).status, 404);
  assert.equal((await call('DELETE', `/staff/${sec.as}`, doctor)).status, 204);
  assert.equal((await call('GET', '/me/access', sec)).status, 403);
  // يمكن لصاحب المنشأة إعادتها، إلا إذا أوقفتها الإدارة
  assert.equal((await add({ phone: SECRETARY, role: 'secretary', displayName: 'سلمى' })).body.status, 'active');
  assert.equal((await call('GET', '/me/access', sec)).status, 200);
  assert.equal((await call('POST', `/admin/memberships/${sec.as}/suspend`, admin)).status, 204);
  assert.equal((await add({ phone: SECRETARY, role: 'secretary', displayName: 'سلمى' })).status, 409);
});

test('a facility owner cannot touch the staff of another facility', async () => {
  const t = await login(PHARMA);
  await call('POST', '/professionals/apply', { token: t, body: {
    role: 'pharmacist', displayName: 'صيدلي', licenseNo: 'P-1',
    facility: { type: 'pharmacy', name: 'صيدلية', area: 'عرفات', licenseNo: 'PH-1' } } });
  const pharma = await strong(PHARMA);
  await call('POST', `/admin/memberships/${pharma.as}/approve`, admin);
  const s = await call('POST', '/staff', { ...doctor, body: { phone: '+22220000009', role: 'secretary', displayName: 'ف' } });
  assert.equal((await call('DELETE', `/staff/${s.body.id}`, pharma)).status, 404);
  assert.equal((await call('GET', '/staff', pharma)).body.length, 1);
});

test('an active facility license cannot be approved twice', async () => {
  const token = await login('+22220000005');
  const m = await call('POST', '/professionals/apply', { token, body: {
    role: 'doctor', displayName: 'آخر', licenseNo: 'M-2',
    facility: { type: 'clinic', name: 'نسخة', area: 'لكصر', licenseNo: 'C-1' } } });
  assert.equal((await call('POST', `/admin/memberships/${m.body.id}/approve`, admin)).status, 409);
  assert.equal((await call('GET', '/me', { token })).body.memberships[0].status, 'pending');
  assert.equal((await call('POST', `/admin/memberships/${m.body.id}/reject`, admin)).status, 204);
});

test('TOTP: a code cannot be replayed, and failures lock it', async () => {
  const token = await login(DOCTOR);
  const send = (code: string) => call('POST', '/auth/totp/verify', { token, body: { code } }).then((r) => r.status);
  const [{ totp_last_step: step }] = await db.all('SELECT totp_last_step FROM users WHERE phone = $1', [DOCTOR]);
  const used = totpCode(secrets.get(DOCTOR)!, Number(step));
  for (let i = 0; i < 5; i++) assert.equal(await send(used), 401);
  assert.equal(await send(used), 429);
});

test('TOTP reset and suspension by the admin end access at once', async () => {
  const { id } = (await call('GET', '/me', doctor)).body;
  assert.equal((await call('POST', `/admin/memberships/${admin.as}/suspend`, admin)).status, 404);
  assert.equal((await call('POST', `/admin/memberships/${doctor.as}/suspend`, admin)).status, 204);
  assert.equal((await call('GET', '/me/access', doctor)).status, 403);
  assert.equal((await call('POST', `/admin/users/${id}/totp/reset`, admin)).status, 204);
  assert.equal((await call('GET', '/me', doctor)).status, 401);
});

test('the audit log records actions and cannot be changed', async () => {
  const { body } = await call('GET', '/admin/audit?limit=200', admin);
  for (const action of ['auth.login', 'membership.active', 'staff.add', 'auth.totp_reset', 'patient.create']) {
    assert.ok(body.some((r: { action: string }) => r.action === action), action);
  }
  for (const sql of ['DELETE FROM audit_log', `UPDATE audit_log SET action = 'x'`, 'TRUNCATE audit_log']) {
    await assert.rejects(db.all(sql), /append-only/);
  }
});

test('secrets are not stored in clear', async () => {
  const [u] = await db.all('SELECT totp_secret FROM users WHERE phone = $1', [ADMIN]);
  assert.ok(!u.totp_secret.includes(secrets.get(ADMIN)!));
  const rows = await db.all('SELECT 1 FROM sessions WHERE token_hash = $1', [Buffer.from(admin.token)]);
  assert.equal(rows.length, 0);
});
