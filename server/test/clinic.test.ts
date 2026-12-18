import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ADMIN, app, base, call, db, login, sent, sms, start, stop, strong } from './helpers';

/* eslint-disable @typescript-eslint/no-require-imports */
const { clock } = require('../src/clock') as typeof import('../src/clock');
const { AppointmentsService } = require('../src/appointments') as typeof import('../src/appointments');

type Auth = { token: string; as: string };
const P1 = '+22230000001', P2 = '+22230000002';
let admin: Auth, aicha: Auth, mohamed: Auth, desk: Auth, lab: Auth, lab2: Auth, pharma: Auth;
let t1: string, t2: string, maryam: any, other: any;

async function pro(phone: string, role: string, type: string, license: string): Promise<Auth> {
  const token = await login(phone);
  await call('POST', '/professionals/apply', { token, body: { role, displayName: license, licenseNo: license, specialty: 'طب عام',
    facility: { type, name: `منشأة ${license}`, area: 'لكصر', licenseNo: license } } });
  const auth = await strong(phone);
  await call('POST', `/admin/memberships/${auth.as}/approve`, admin);
  return auth;
}
async function open(doctor: Auth, p: any, phone: string) {
  const r = await call('POST', '/access/requests', { ...doctor, body: { healthNo: p.healthNo } });
  assert.equal((await call('POST', `/access/requests/${r.body.requestId}/unlock`, { ...doctor, body: { code: sms.get(phone) } })).status, 200);
}
const now = (date: string, time = '07:00') => { clock.today = () => date; clock.time = () => time; };
const book = (time: string, date = '2026-12-21', token = t1, patientId = maryam.id, doctorId = aicha.as) =>
  call('POST', '/appointments', { token, body: { doctorId, patientId, date, time } });

before(async () => {
  await start();
  now('2026-12-21'); // الاثنين
  admin = await strong(ADMIN);
  aicha = await pro('+22220000002', 'doctor', 'clinic', 'M-1');
  mohamed = await pro('+22220000003', 'doctor', 'clinic', 'M-2');
  await call('POST', '/staff', { ...aicha, body: { phone: '+22220000004', role: 'secretary', displayName: 'سلمى' } });
  desk = await strong('+22220000004');
  lab = await pro('+22220000005', 'lab_tech', 'lab', 'L-1');
  lab2 = await pro('+22220000006', 'lab_tech', 'lab', 'L-2');
  pharma = await pro('+22220000007', 'pharmacist', 'pharmacy', 'PH-1');
  t1 = await login(P1);
  t2 = await login(P2);
  maryam = (await call('POST', '/patients', { token: t1, body: { fullName: 'مريم', birthDate: '1992-01-01', sex: 'female', relation: 'self' } })).body;
  other = (await call('POST', '/patients', { token: t2, body: { fullName: 'علي', birthDate: '1990-01-01', sex: 'male', relation: 'self' } })).body;
  const h = await call('PUT', '/hours', { ...aicha, body: { slotMinutes: 30, days: [{ weekday: 1, opens: '08:00', closes: '10:00' }, { weekday: 2, opens: '08:00', closes: '09:00' }] } });
  assert.equal(h.status, 200);
});
after(stop);

test('slots follow the hours, the time of day and the leaves', async () => {
  const get = async () => (await call('GET', `/doctors/${aicha.as}/slots?date=2026-12-21`, { token: t1 })).body;
  now('2026-12-21', '08:10');
  let week = await get();
  assert.deepEqual(week[0].times, ['08:30', '09:00', '09:30']);
  assert.deepEqual(week[1].times, ['08:00', '08:30']);
  assert.deepEqual(week[2].times, []);
  now('2026-12-21');
  await call('POST', '/hours/leaves', { ...aicha, body: { from: '2026-12-22', to: '2026-12-23' } });
  week = await get();
  assert.deepEqual([week[0].times.length, week[1].times.length], [4, 0]);
  const dir = (await call('GET', '/doctors', { token: t1 })).body;
  assert.deepEqual(dir.doctors.find((d: any) => d.id === aicha.as).next, { date: '2026-12-21', time: '08:00' });
  assert.equal(dir.doctors.find((d: any) => d.id === mohamed.as).next, null);
  assert.equal((await call('PUT', '/hours', { ...desk, body: { slotMinutes: 30, days: [] } })).status, 403);
});

test('booking: one slot goes to one patient, and only for your own family', async () => {
  assert.equal((await book('08:00', '2026-12-21', t1, other.id)).status, 404);
  assert.equal((await book('08:10')).status, 409);
  assert.equal((await book('08:00', '2026-12-22')).status, 409);
  assert.equal((await book('08:00', '2027-06-21')).status, 400);
  const race = await Promise.all([book('08:00'), book('08:00', '2026-12-21', t2, other.id)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const loser = race[0].status === 409 ? () => book('08:30') : () => book('08:30', '2026-12-21', t2, other.id);
  assert.equal((await loser()).status, 201);
  assert.equal((await book('09:30')).status, 409);
  const mine = (await call('GET', '/appointments', { token: t1 })).body;
  assert.equal(mine.length, 1);
  assert.equal((await call('DELETE', `/appointments/${mine[0].id}`, { token: t2 })).status, 404);
  const moved = await call('PUT', `/appointments/${mine[0].id}`, { token: t1, body: { date: '2026-12-28', time: '09:00' } });
  assert.deepEqual([moved.status, moved.body.status], [200, 'pending']);
});

test('the secretary confirms and gives queue numbers, for her clinic only', async () => {
  const day = (auth: Auth, doctorId = aicha.as, date = '2026-12-28') => call('GET', `/clinic/appointments?doctorId=${doctorId}&date=${date}`, auth);
  assert.equal((await day(desk, mohamed.as)).status, 404);
  assert.equal((await day(mohamed)).status, 403);
  const [a] = (await day(desk)).body;
  assert.ok(!('diagnosis' in a) && a.patientName === 'مريم');
  const set = (status: string, auth = desk) => call('POST', `/clinic/appointments/${a.id}/status`, { ...auth, body: { status } }).then((r) => r.status);
  assert.equal(await set('done'), 409);
  sent.length = 0;
  assert.equal(await set('confirmed'), 204);
  assert.ok(sent[0].phone === P1 && sent[0].text.includes('09:00'));

  const found = await call('POST', '/clinic/find', { ...desk, body: { text: '30000002' } });
  assert.equal(found.body[0].id, other.id);
  assert.deepEqual((await call('POST', '/clinic/find', { ...desk, body: { text: 'علي' } })).body, []);
  const walk = (body: object) => call('POST', '/clinic/walk-in', { ...desk, body: { doctorId: aicha.as, ...body } });
  const fresh = (phone: string, fullName: string) => ({ newPatient: { phone, fullName, birthDate: '1980-01-01', sex: 'male', relation: 'self' } });
  const two = await Promise.all([walk(fresh('40000001', 'أ')), walk(fresh('40000002', 'ب'))]);
  assert.deepEqual(two.map((r) => r.body.queueNo).sort(), [1, 2]);
  // هاتف لديه ملف شخصي: يُضاف كفرد من العائلة
  assert.equal((await walk(fresh(P1, 'طفل'))).body.queueNo, 3);
  assert.equal((await walk({})).status, 400);
  assert.equal((await call('GET', `/records/${maryam.id}`, desk)).status, 403);
});

test('the reminder for tomorrow is sent once, to confirmed appointments', async () => {
  now('2026-12-27');
  const remind = () => app.get(AppointmentsService).remind();
  sent.length = 0;
  assert.deepEqual([await remind(), await remind(), sent.length], [1, 0, 1]);
  now('2026-12-21');
});

let order: any;
test('lab: one laboratory takes the order, and sees no diagnosis', async () => {
  await open(aicha, maryam, P1);
  await call('POST', `/records/${maryam.id}/visits`, { ...aicha, body: { diagnosis: 'تشخيص سري' } });
  const o = await call('POST', `/records/${maryam.id}/lab-orders`, { ...aicha, body: { tests: [{ name: 'سكر الدم الصائم', unit: 'غ/ل' }, { name: 'تعداد الدم' }] } });
  assert.equal(o.status, 201);
  assert.equal((await call('POST', `/records/${other.id}/lab-orders`, { ...aicha, body: { tests: [{ name: 'x' }] } })).status, 403);
  const find = (auth: Auth) => call('POST', '/lab/find', { ...auth, body: { number: o.body.number.toLowerCase() } });
  order = (await find(lab)).body;
  assert.ok(order.patientName === 'مريم' && !JSON.stringify(order).includes('سري') && !('patientId' in order));
  const send = (auth: Auth, body: object) => call('POST', `/lab/orders/${order.id}/results`, { ...auth, body });
  const results = order.tests.map((t: any, i: number) => ({ testId: t.id, value: String(i + 1) }));
  assert.equal((await send(lab, { results })).status, 409);
  const race = await Promise.all([lab, lab2].map((l) => call('POST', `/lab/orders/${order.id}/receive`, l)));
  assert.deepEqual(race.map((r) => r.status).sort(), [204, 409]);
  const winner = race[0].status === 204 ? lab : lab2, loser = winner === lab ? lab2 : lab;
  assert.equal((await find(loser)).status, 409);
  assert.equal((await send(loser, { results })).status, 409);
  assert.equal((await send(winner, { results: results.slice(1) })).status, 400);
  assert.equal((await send(winner, { results, file: { name: 'x.pdf', base64: Buffer.from('<html>').toString('base64') } })).status, 400);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300_000, 65)]);
  sent.length = 0;
  assert.equal((await send(winner, { results, file: { name: 'x.pdf', base64: pdf.toString('base64') } })).status, 204);
  assert.ok(sent.length === 1 && !sent[0].text.includes('سكر'));
  assert.equal((await send(winner, { results })).status, 409);
  const file = await call('GET', `/patients/${maryam.id}/lab-orders/${order.id}/file`, { token: t1 });
  assert.ok(Buffer.from(file.body.base64, 'base64').equals(pdf));
  assert.equal((await call('GET', `/patients/${maryam.id}/lab-orders/${order.id}/file`, { token: t2 })).status, 404);
  assert.equal((await call('GET', `/lab-orders/${order.id}/file`, mohamed)).status, 403);
  const [{ sealed }] = await db.all('SELECT sealed FROM lab_files');
  assert.ok(!sealed.includes(Buffer.from('%PDF')));

  assert.equal((await call('POST', `/lab-orders/${order.id}/seen`, { ...aicha, body: { note: 'نناقشها' } })).status, 204);
  assert.equal((await call('POST', `/lab/orders/${order.id}/correct`, { ...winner, body: { testId: results[0].testId, value: '9', reason: 'خطأ كتابة' } })).status, 204);
  const rec = (await call('GET', `/patients/${maryam.id}/record`, { token: t1 })).body.labs[0];
  assert.deepEqual([rec.tests[0].value, rec.tests[0].history[0].value, rec.doctorNote, rec.seenAt], ['9', '1', 'نناقشها', null]);
});

test('export needs a fresh code, and the shared link can be closed', async () => {
  const code = () => call('POST', `/patients/${maryam.id}/export/code`, { token: t1 });
  const exp = (c: string, link = false, token = t1) => call('POST', `/patients/${maryam.id}/export`, { token, body: { code: c, link } });
  assert.equal((await code()).status, 204);
  assert.equal((await code()).status, 429);
  const good = sms.get(P1)!;
  assert.equal((await exp(good, false, t2)).status, 404);
  assert.equal((await exp(good === '000000' ? '111111' : '000000')).status, 401);
  const r = await exp(good);
  assert.ok(r.body.record.visits.length === 1 && r.body.record.labs.length === 1);
  assert.equal((await exp(good)).status, 401);
  await db.all(`UPDATE export_codes SET created_at = created_at - interval '1 minute'`);
  await code();
  const token = (await exp(sms.get(P1)!, true)).body.url.split('#share-')[1];
  const view = () => call('POST', '/public/shared', { body: { token } });
  const shared = await view();
  assert.equal(shared.body.record.patient.fullName, 'مريم');
  const [l] = (await call('GET', `/patients/${maryam.id}/links`, { token: t1 })).body;
  assert.equal(l.views, 1);
  assert.equal((await call('POST', `/patients/${maryam.id}/links/${l.id}/close`, { token: t1 })).status, 204);
  assert.equal((await view()).status, 404);
});

test('stock search and messages to the doctor', async () => {
  await call('PUT', '/pharmacy/stock', { ...pharma, body: { drug: 'ميتفورمين 500 مغ', state: 'available' } });
  const s = await call('GET', `/stock?drug=${encodeURIComponent('ميتفورمين 850 مغ')}`, { token: t1 });
  assert.equal(s.body[0].state, 'available');
  const rx = await call('POST', `/records/${maryam.id}/prescriptions`, { ...aicha, body: { items: [{ drug: 'ميتفورمين', dose: 'x', quantity: 1 }] } });
  const miss = (token: string) => call('POST', `/patients/${maryam.id}/prescriptions/${rx.body.id}/not-found`, { token, body: {} }).then((r) => r.status);
  assert.deepEqual([await miss(t2), await miss(t1), await miss(t1)], [404, 204, 409]);
  assert.equal((await call('POST', `/pharmacy/ask/${rx.body.number}`, { ...pharma, body: { note: 'سفر' } })).status, 204);
  const list = (await call('GET', '/doctor-requests', aicha)).body;
  assert.deepEqual(list.map((x: any) => x.kind), ['not_found', 'early']);
  assert.deepEqual((await call('GET', '/doctor-requests', mohamed)).body, []);
  assert.equal((await call('POST', `/doctor-requests/${list[0].id}/handled`, mohamed)).status, 404);
  assert.equal((await call('POST', `/doctor-requests/${list[0].id}/handled`, aicha)).status, 204);
  const c = await call('POST', '/pharmacy/check', { ...pharma, body: { code: rx.body.number } });
  await call('POST', '/pharmacy/dispense', { ...pharma, body: { code: rx.body.number, shareNo: 1, requestId: randomUUID(), items: [{ itemId: c.body.current.items[0].id, quantity: 1 }] } });
  assert.equal((await call('GET', '/pharmacy/history', pharma)).body.length, 1);
});

test('the browser session is an HttpOnly strict cookie, and demo routes do not exist', async () => {
  await db.all(`UPDATE otp_challenges SET created_at = created_at - interval '2 minutes'`);
  const r = await call('POST', '/auth/otp/request', { body: { phone: P2 } });
  const v = await fetch(`${base}/auth/otp/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challengeId: r.body.challengeId, code: sms.get(P2) }) });
  const cookie = v.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const me = () => fetch(`${base}/me`, { headers: { cookie: cookie.split(';')[0] } }).then((x) => x.status);
  assert.equal(await me(), 200);
  await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie: cookie.split(';')[0] } });
  assert.equal(await me(), 401);
  assert.equal((await call('GET', '/demo/sms')).status, 404);
  assert.equal((await call('GET', '/admin/members', admin)).status, 200);
});
