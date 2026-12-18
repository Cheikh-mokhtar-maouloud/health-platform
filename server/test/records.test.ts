import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ADMIN, app, base, call, db, login, sent, sms, start, stop, strong } from './helpers';

/* eslint-disable @typescript-eslint/no-require-imports */
const { clock } = require('../src/clock') as typeof import('../src/clock');
const { addMonths, currentShare, schedule } = require('../src/shares') as typeof import('../src/shares');
const { allergyConflicts, drugKey } = require('../src/drugs') as typeof import('../src/drugs');
const { PrescriptionsService } = require('../src/prescriptions') as typeof import('../src/prescriptions');

type Auth = { token: string; as: string };
const PATIENT = '+22230000001';
let admin: Auth, aicha: Auth, mohamed: Auth, pharma: Auth;
let patientToken: string, patientId: string, healthNo: string;

async function professional(phone: string, role: string, type: string, displayName: string, license: string): Promise<Auth> {
  const token = await login(phone);
  await call('POST', '/professionals/apply', { token, body: {
    role, displayName, licenseNo: license, facility: { type, name: `منشأة ${displayName}`, area: 'لكصر', licenseNo: license } } });
  const auth = await strong(phone);
  assert.equal((await call('POST', `/admin/memberships/${auth.as}/approve`, admin)).status, 204);
  return auth;
}

async function open(doctor: Auth, no = healthNo) {
  const r = await call('POST', '/access/requests', { ...doctor, body: { healthNo: no } });
  assert.equal(r.status, 201);
  const u = await call('POST', `/access/requests/${r.body.requestId}/unlock`, { ...doctor, body: { code: sms.get(PATIENT) } });
  assert.equal(u.status, 200);
  return u.body.patientId as string;
}

const prescribe = (body: object, doctor = mohamed) => call('POST', `/records/${patientId}/prescriptions`, { ...doctor, body });
const check = (code: string) => call('POST', '/pharmacy/check', { ...pharma, body: { code } });
const dispense = (code: string, shareNo: number, itemId: string, quantity: number, extra = {}) =>
  call('POST', '/pharmacy/dispense', { ...pharma, body: { code, shareNo, requestId: randomUUID(), items: [{ itemId, quantity }], ...extra } });
const on = (date: string) => { clock.today = () => date; };

before(async () => {
  await start();
  on('2026-10-28');
  admin = await strong(ADMIN);
  aicha = await professional('+22220000002', 'doctor', 'clinic', 'د. عائشة', 'M-1');
  mohamed = await professional('+22220000003', 'doctor', 'clinic', 'د. محمد', 'M-2');
  pharma = await professional('+22220000004', 'pharmacist', 'pharmacy', 'صيدلي', 'P-1');
  patientToken = await login(PATIENT);
  const p = await call('POST', '/patients', { token: patientToken, body: { fullName: 'أحمد', birthDate: '1958-01-01', sex: 'male', relation: 'self' } });
  patientId = p.body.id;
  healthNo = p.body.healthNo;
});
after(stop);

// ---------- الحساب ----------

test('shares: dates come from the start, and month ends are clamped', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonths('2026-11-30', 3), '2027-02-28');
  const s = schedule({ startDate: '2026-10-28', shares: 3, intervalMonths: 1, earlyDays: 7, validDays: 90 });
  assert.deepEqual(s.map((x) => [x.opens, x.due, x.closes]), [
    ['2026-10-28', '2026-10-28', '2026-11-21'], ['2026-11-21', '2026-11-28', '2026-12-21'], ['2026-12-21', '2026-12-28', '2027-01-28']]);
  assert.equal(currentShare(s, '2026-10-27'), undefined);
  assert.equal(currentShare(s, '2026-11-20')?.no, 1);
  assert.equal(currentShare(s, '2026-11-21')?.no, 2);
  assert.equal(currentShare(s, '2027-01-28'), undefined);
});

test('drug names: allergy groups and the same drug in another strength', () => {
  assert.deepEqual(allergyConflicts('أموكسيسيلين 500 مغ', ['بنسلين']), ['بنسلين']);
  assert.deepEqual(allergyConflicts('Amoxicilline 1 g', ['بنسلين']), ['بنسلين']);
  assert.deepEqual(allergyConflicts('باراسيتامول 500 مغ', ['بنسلين']), []);
  assert.equal(drugKey('أملوديبين 5 مغ'), drugKey('املوديبين 10 مغ'));
});

// ---------- الموافقة ----------

test('a file stays closed without consent, and wrong codes end the request', async () => {
  assert.equal((await call('GET', `/records/${patientId}`, aicha)).status, 403);
  assert.equal((await call('POST', '/access/requests', { ...pharma, body: { healthNo } })).status, 403);
  assert.equal((await call('POST', '/access/requests', { ...aicha, body: { healthNo: 'MR-00000000' } })).status, 404);
  const r = await call('POST', '/access/requests', { ...aicha, body: { healthNo } });
  const code = sms.get(PATIENT)!;
  assert.match(code, /^\d{4}$/);
  assert.ok(!JSON.stringify(r.body).includes(code));
  const seen = await call('GET', `/patients/${patientId}/access`, { token: patientToken });
  assert.equal(seen.body.grants[0].code, code);
  const unlock = (c: string, d = aicha) => call('POST', `/access/requests/${r.body.requestId}/unlock`, { ...d, body: { code: c } }).then((x) => x.status);
  assert.equal(await unlock(code, mohamed), 401);
  const bad = code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 3; i++) assert.equal(await unlock(bad), 401);
  assert.equal(await unlock(code), 401);
});

test('consent opens the file for that doctor only, and the patient can close it', async () => {
  await open(aicha);
  assert.equal((await call('GET', `/records/${patientId}`, aicha)).status, 200);
  assert.equal((await call('GET', `/records/${patientId}`, mohamed)).status, 403);
  const { body } = await call('GET', `/patients/${patientId}/access`, { token: patientToken });
  const grant = body.grants.find((g: any) => g.status === 'active');
  assert.equal(grant.doctor, 'د. عائشة');
  assert.ok(body.log.some((l: any) => l.action === 'record.read' && l.who === 'د. عائشة'));
  const other = await login('+22230000009');
  assert.equal((await call('GET', `/patients/${patientId}/access`, { token: other })).status, 404);
  assert.equal((await call('POST', `/patients/${patientId}/access/${grant.id}/close`, { token: other })).status, 404);
  assert.equal((await call('POST', `/patients/${patientId}/access/${grant.id}/close`, { token: patientToken })).status, 204);
  assert.equal((await call('GET', `/records/${patientId}`, aicha)).status, 403);
});

test('consent expires after 24 hours, and requests per patient are limited', async () => {
  await open(aicha);
  await db.all(`UPDATE access_grants SET expires_at = now() WHERE status = 'active'`);
  assert.equal((await call('GET', `/records/${patientId}`, aicha)).status, 403);
  for (let i = 0; i < 2; i++) await open(aicha);
  assert.equal((await call('POST', '/access/requests', { ...aicha, body: { healthNo } })).status, 429);
});

test('emergency access needs a reason, tells the patient and waits for review', async () => {
  const doctor = await professional('+22220000006', 'doctor', 'clinic', 'د. خديجة', 'M-3');
  assert.equal((await call('POST', '/access/emergency', { ...doctor, body: { healthNo, reason: 'x' } })).status, 400);
  sent.length = 0;
  assert.equal((await call('POST', '/access/emergency', { ...doctor, body: { healthNo, reason: 'المريض فاقد الوعي' } })).status, 201);
  assert.ok(sent.some((m) => m.phone === PATIENT && m.text.includes('طارئة')));
  assert.equal((await call('GET', `/records/${patientId}`, doctor)).status, 200);
  assert.equal((await call('GET', '/admin/emergencies', doctor)).status, 403);
  const list = (await call('GET', '/admin/emergencies', admin)).body;
  assert.equal(list.length, 1);
  assert.ok(!('fullName' in list[0]));
  const review = () => call('POST', `/admin/emergencies/${list[0].id}/review`, { ...admin, body: { result: 'accepted' } }).then((r) => r.status);
  assert.equal(await review(), 204);
  assert.equal(await review(), 404);
});

// ---------- الملف ----------

test('another doctor sees who wrote each visit, and a correction keeps the original', async () => {
  const visit = await call('POST', `/records/${patientId}/visits`, { ...aicha, body: { diagnosis: 'زكام', notes: 'راحة' } });
  assert.equal(visit.status, 201);
  assert.equal((await call('POST', `/records/${patientId}/facts`, { ...aicha, body: { kind: 'allergy', label: 'بنسلين' } })).status, 201);
  assert.equal((await call('POST', `/records/${patientId}/facts`, { ...aicha, body: { kind: 'allergy', label: 'بنسلين' } })).status, 409);
  await open(mohamed);
  const fix = (d: Auth) => call('POST', `/records/${patientId}/visits/${visit.body.id}/corrections`, { ...d, body: { diagnosis: 'إنفلونزا', reason: 'نتيجة لاحقة' } });
  assert.equal((await fix(mohamed)).status, 404);
  assert.equal((await fix(aicha)).status, 201);
  const { body } = await call('GET', `/records/${patientId}`, mohamed);
  assert.equal(body.visits[0].doctor.name, 'د. عائشة');
  assert.equal(body.visits[0].diagnosis, 'زكام');
  assert.equal(body.visits[0].corrections[0].diagnosis, 'إنفلونزا');
  assert.equal(body.allergies[0].addedBy, 'د. عائشة');
  await assert.rejects(db.all(`UPDATE visits SET diagnosis = 'x'`), /append-only/);
  await assert.rejects(db.all('DELETE FROM visit_corrections'), /append-only/);
});

// ---------- الوصفات ----------

test('a simple prescription: allergy warning, partial then full, never twice', async () => {
  const bad = { items: [{ drug: 'أموكسيسيلين 500 مغ', dose: 'كما كتب الطبيب', quantity: 1 }] };
  const warned = await prescribe(bad);
  assert.equal(warned.status, 409);
  assert.equal(warned.body.warnings[0].type, 'allergy');

  const rx = await prescribe({ items: [{ drug: 'باراسيتامول 500 مغ', dose: 'كما كتب الطبيب', quantity: 2 }] });
  assert.equal(rx.status, 201);
  const c = await check(rx.body.number);
  assert.equal(c.body.patient.fullName, 'أحمد');
  assert.deepEqual(c.body.patient.allergies, ['بنسلين']);
  assert.ok(!JSON.stringify(c.body).includes('زكام'));
  assert.equal((await check(rx.body.qr)).body.number, rx.body.number);
  const item = c.body.current.items[0].id;

  assert.equal((await dispense(rx.body.number, 1, item, 3)).status, 409);
  const requestId = randomUUID();
  const first = await dispense(rx.body.number, 1, item, 1, { requestId });
  assert.equal(first.body.status, 'open');
  const again = await dispense(rx.body.number, 1, item, 1, { requestId });
  assert.equal(again.body.current.items[0].remaining, 1);
  const race = await Promise.all([1, 2, 3].map(() => dispense(rx.body.number, 1, item, 1)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await check(rx.body.number)).body.dispensable, false);
  assert.equal((await check('RX-00000000')).status, 404);
});

let longRx: { id: string; number: string; qr: string };
let longItem: string;

test('a long-term drug: one share a month, open 7 days early, no extra share', async () => {
  const body = { shares: 6, items: [{ drug: 'ميتفورمين 500 مغ', dose: 'كما كتب الطبيب', quantity: 1 }] };
  assert.equal((await prescribe(body)).status, 400);
  const rx = await prescribe({ ...body, reviewBefore: '2027-03-20' });
  longRx = rx.body;
  const dup = await prescribe({ items: [{ drug: 'ميتفورمين 850 مغ', dose: 'x', quantity: 1 }] }, aicha);
  assert.equal(dup.status, 409);
  assert.deepEqual([dup.body.warnings[0].type, dup.body.warnings[0].doctor], ['duplicate', 'د. محمد']);

  longItem = (await check(longRx.number)).body.current.items[0].id;
  assert.equal((await dispense(longRx.number, 1, longItem, 1)).status, 200);
  on('2026-11-20');
  const early = await check(longRx.number);
  assert.deepEqual([early.body.dispensable, early.body.nextOpens], [false, '2026-11-21']);
  assert.equal((await dispense(longRx.number, 2, longItem, 1)).status, 409);
  on('2026-11-21');
  assert.equal((await dispense(longRx.number, 2, longItem, 1)).body.nextOpens, '2026-12-21');
  assert.equal((await dispense(longRx.number, 2, longItem, 1)).status, 409);
});

test('the reminder is sent once, seven days before, without the drug name', async () => {
  const remind = () => app.get(PrescriptionsService).remind();
  on('2026-12-20');
  assert.equal(await remind(), 0);
  on('2026-12-21');
  sent.length = 0;
  assert.equal(await remind(), 1);
  assert.equal(await remind(), 0);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].text.includes('2026-12-28') && !sent[0].text.includes('ميتفورمين'));
});

test('paper: printing kills the app code, and the balance does not change', async () => {
  const mine = () => call('GET', `/patients/${patientId}/prescriptions`, { token: patientToken })
    .then((r) => r.body.find((x: any) => x.id === longRx.id));
  assert.equal((await mine()).qr, longRx.qr);
  const paper = await call('POST', `/prescriptions/${longRx.id}/reissue`, { ...mohamed, body: { channel: 'paper' } });
  assert.equal(paper.status, 201);
  const after = await mine();
  assert.deepEqual([after.qr, after.number], [undefined, undefined]);
  const own = await call('GET', `/patients/${patientId}/record`, { token: patientToken });
  assert.ok(!JSON.stringify(own.body).includes(paper.body.number));
  for (const old of [longRx.number, longRx.qr]) assert.equal((await check(old)).body.code, 'replaced');
  const now = await check(paper.body.number);
  assert.equal(now.body.current.no, 3);
  assert.equal((await dispense(paper.body.number, 3, longItem, 1)).status, 400);
  longRx = { id: longRx.id, ...paper.body };
});

test('an unregistered pharmacy records the paper with the patient code', async () => {
  const pub = (path: string, body: object) => call('POST', `/public/prescriptions/${path}`, { body });
  assert.equal((await pub('check', { code: longRx.number })).status, 400);
  const c = await pub('check', { code: longRx.qr });
  assert.equal(c.body.current.no, 3);
  assert.ok(!JSON.stringify(c.body).includes('أحمد'));
  assert.equal((await pub('code', { code: longRx.qr })).status, 204);
  const patientCode = sms.get(PATIENT)!;
  const give = (code: string, requestId: string = randomUUID()) => pub('dispense', {
    code: longRx.qr, requestId, shareNo: 3, items: [{ itemId: longItem, quantity: 1 }], paperStamped: true,
    patientCode: code, pharmacyName: 'صيدلية بعيدة', pharmacyPhone: '45000001' });
  assert.equal((await give(patientCode === '000000' ? '111111' : '000000')).status, 401);
  const id = randomUUID();
  assert.equal((await give(patientCode, id)).body.nextOpens, '2027-01-21');
  assert.equal((await give(patientCode, id)).status, 200);
  assert.equal((await give(patientCode)).status, 401);
  // الصيدلية المسجلة ترى الرصيد نفسه
  const reg = await check(longRx.qr);
  assert.deepEqual([reg.body.dispensable, reg.body.lastGiven.pharmacy], [false, 'صيدلية بعيدة']);
  const rows = await db.all('SELECT sum(quantity)::int AS n FROM dispensations WHERE prescription_id = $1', [longRx.id]);
  assert.equal(rows[0].n, 3);

  const appRx = await prescribe({ items: [{ drug: 'فيتامين د', dose: 'x', quantity: 1 }] });
  assert.equal((await pub('check', { code: appRx.body.qr })).status, 403);
});

test('the doctor can open a share early, and a missed month is not added up', async () => {
  const release = () => call('POST', `/prescriptions/${longRx.id}/release`, { ...mohamed, body: { reason: 'سفر' } });
  on('2026-12-25');
  assert.equal((await release()).body.shareNo, 4);
  assert.equal((await release()).status, 409);
  assert.equal((await check(longRx.number)).body.current.no, 4);
  on('2027-02-21');
  const late = await check(longRx.number);
  assert.equal(late.body.current.no, 5);
  assert.equal(late.body.current.items[0].remaining, 1);
});

test('stopping closes every share at once', async () => {
  const outsider = await professional('+22220000007', 'doctor', 'clinic', 'آخر', 'M-4');
  const stopRx = (d: Auth) => call('POST', `/prescriptions/${longRx.id}/stop`, { ...d, body: { reason: 'تغيير العلاج' } }).then((r) => r.status);
  assert.equal(await stopRx(outsider), 404);
  assert.equal(await stopRx(mohamed), 204);
  assert.equal((await check(longRx.number)).body.status, 'stopped');
  assert.equal((await dispense(longRx.number, 5, longItem, 1, { paperStamped: true })).status, 409);
  await assert.rejects(db.all('DELETE FROM dispensations'), /append-only/);
});

test('the paper check page is served, and /v needs no inline script', async () => {
  const page = await fetch(`${base}/v`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('src="/v.js"') && !/<script>/.test(html));
  assert.equal((await fetch(`${base}/v.js`)).status, 200);
});
