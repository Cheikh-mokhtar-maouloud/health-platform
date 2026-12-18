import { Body, Controller, Get, HttpCode, Injectable, NotFoundException, Post, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import type { Response } from 'express';
import { setSessionCookie } from './auth';
import { clock } from './clock';
import { encrypt, hashToken, newToken } from './crypto';
import { Db } from './db';
import { drugKey } from './drugs';
import { Public } from './guard';
import { addDays, addMonths } from './shares';
import { SmsSender } from './sms';

/** حسابات وهمية للتجربة. لا يُحمَّل هذا الملف إلا مع DEMO=1، ويرفضه وضع الإنتاج. */
const PEOPLE = {
  patient: '+22220000001', aicha: '+22220000002', mohamed: '+22220000003', desk: '+22220000004',
  pharmacy: '+22220000005', lab: '+22220000006', admin: '+22220000007',
} as const;

class WhoDto {
  @IsIn(Object.keys(PEOPLE)) who: keyof typeof PEOPLE;
}

@Injectable()
export class DemoService {
  constructor(private readonly db: Db, readonly sms: SmsSender) {}

  async login(who: keyof typeof PEOPLE) {
    const u = await this.db.one('SELECT id FROM users WHERE phone = $1', [PEOPLE[who]]);
    if (!u) throw new NotFoundException('غير موجود');
    const token = newToken();
    await this.db.all(
      `INSERT INTO sessions (user_id, token_hash, expires_at, strong_until) VALUES ($1,$2, now() + interval '7 days', now() + interval '7 days')`,
      [u.id, hashToken(token)]);
    return { token };
  }

  /** مرة واحدة على قاعدة فارغة */
  async seed() {
    if (await this.db.one('SELECT 1 FROM users LIMIT 1')) return;
    const today = clock.today();
    await this.db.tx(async (c) => {
      const row = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].id as string;
      const user = (phone: string, name: string) => row('INSERT INTO users (phone, full_name, totp_confirmed_at) VALUES ($1,$2,now()) RETURNING id', [phone, name]);
      const facility = (type: string, name: string, area: string, lic: string, status = 'active') =>
        row('INSERT INTO facilities (type, name, area, license_no, status) VALUES ($1,$2,$3,$4,$5) RETURNING id', [type, name, area, lic, status]);
      const member = (u: string, f: string | null, role: string, name: string, lic: string | null, spec: string | null, owner = true, status = 'active') =>
        row(`INSERT INTO memberships (user_id, facility_id, role, display_name, license_no, specialty, is_owner, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [u, f, role, name, lic, spec, owner, status]);
      const patient = async (u: string, no: string, name: string, birth: string, sex: string, rel: string) => {
        const id = await row('INSERT INTO patients (health_no, full_name, birth_date, sex) VALUES ($1,$2,$3,$4) RETURNING id', [no, name, birth, sex]);
        await c.query('INSERT INTO patient_guardians (patient_id, user_id, relation, created_at) VALUES ($1,$2,$3, clock_timestamp())', [id, u, rel]);
        return id;
      };

      const maryam = await user(PEOPLE.patient, 'مريم بنت أحمد');
      const admin = await user(PEOPLE.admin, 'الإدارة');
      await member(admin, null, 'admin', 'الإدارة', null, null, false);
      const clinicA = await facility('clinic', 'عيادة عائشة', 'تفرغ زينة', 'C-00101');
      const aicha = await member(await user(PEOPLE.aicha, 'عائشة'), clinicA, 'doctor', 'د. عائشة', 'M-00287', 'طب عام');
      await member(await user(PEOPLE.desk, 'سلمى'), clinicA, 'secretary', 'سلمى', null, null, false);
      const mohamed = await member(await user(PEOPLE.mohamed, 'محمد'), await facility('clinic', 'عيادة القلب', 'لكصر', 'C-00102'), 'doctor', 'د. محمد', 'M-00193', 'أمراض القلب');
      const khadija = await member(await user('+22220000008', 'خديجة'), await facility('clinic', 'عيادة الأطفال', 'عرفات', 'C-00103'), 'doctor', 'د. خديجة', 'M-00311', 'طب الأطفال');
      const nour = await facility('pharmacy', 'صيدلية النور', 'لكصر', 'PH-0087');
      await member(await user(PEOPLE.pharmacy, 'الصيدلي'), nour, 'pharmacist', 'الصيدلي', 'P-0087', null);
      const salam = await facility('pharmacy', 'صيدلية السلام', 'عرفات', 'PH-0090');
      await member(await user('+22220000009', 'صيدلي السلام'), salam, 'pharmacist', 'صيدلي السلام', 'P-0090', null);
      const lab = await member(await user(PEOPLE.lab, 'المختبر'), await facility('lab', 'مختبر الشفاء', 'تفرغ زينة', 'L-0031'), 'lab_tech', 'مسؤول المختبر', 'T-0031', null);
      await member(await user('+22220000010', 'سالم'), await facility('clinic', 'عيادة سالم', 'عرفات', 'C-00198', 'pending'), 'doctor', 'د. سالم', 'M-00412', 'طب عام', true, 'pending');

      for (const [m, opens, closes, days] of [[aicha, '08:00', '18:00', [0, 1, 2, 3, 4, 5, 6]], [mohamed, '09:00', '15:00', [1, 2, 3, 4, 5]], [khadija, '15:00', '20:00', [1, 2, 3, 4, 6]]] as const) {
        for (const d of days) await c.query('INSERT INTO doctor_hours VALUES ($1,$2,$3,$4,30)', [m, d, opens, closes]);
      }

      const self = await patient(maryam, 'MR-48213907', 'مريم بنت أحمد', '1992-03-01', 'female', 'self');
      const sidi = await patient(maryam, 'MR-55120348', 'سيدي', '2020-06-11', 'male', 'child');
      const ahmed = await patient(maryam, 'MR-30981276', 'أحمد', '1958-02-20', 'male', 'parent');

      const fact = (p: string, kind: string, label: string) =>
        c.query('INSERT INTO patient_facts (patient_id, kind, label, added_by) VALUES ($1,$2,$3,$4)', [p, kind, label, mohamed]);
      await fact(self, 'allergy', 'بنسلين');
      await fact(self, 'condition', 'ارتفاع ضغط الدم');
      await fact(ahmed, 'condition', 'السكري');
      const visit = (p: string, m: string, days: number, dx: string, notes: string) =>
        c.query('INSERT INTO visits (patient_id, membership_id, diagnosis, notes, created_at) VALUES ($1,$2,$3,$4,$5)', [p, m, dx, notes, `${addDays(today, -days)}T10:00:00Z`]);
      await visit(self, mohamed, 40, 'ارتفاع ضغط الدم', 'متابعة القياس في المنزل ومراجعة بعد شهرين.');
      await visit(self, khadija, 76, 'زكام', 'راحة وسوائل.');
      await visit(ahmed, mohamed, 55, 'متابعة السكري', 'طلب فحص سكر الدم الصائم.');

      const rx = async (p: string, start: string, shares: number, drug: string, quantity: number, number: string) => {
        const id = await row(
          `INSERT INTO prescriptions (patient_id, membership_id, start_date, shares, valid_days, review_before, created_at) VALUES ($1,$2,$3,$4,90,$5,$6) RETURNING id`,
          [p, mohamed, start, shares, shares > 1 ? addMonths(start, shares - 1) : null, `${start}T10:30:00Z`]);
        const item = await row('INSERT INTO prescription_items (prescription_id, position, drug, dose, quantity) VALUES ($1,0,$2,$3,$4) RETURNING id', [id, drug, 'كما كتب الطبيب', quantity]);
        const token = newToken();
        await c.query(`INSERT INTO prescription_codes (prescription_id, number, token_hash, token_sealed, channel) VALUES ($1,$2,$3,$4,'app')`,
          [id, number, hashToken(token), encrypt(Buffer.from(token))]);
        return (share: number, q: number, at: string) => c.query(
          `INSERT INTO dispensations (prescription_id, item_id, share_no, quantity, request_id, pharmacy_name, pharmacy_phone, created_at)
           VALUES ($1,$2,$3,$4,gen_random_uuid(),'صيدلية السلام','+22220000009',$5)`, [id, item, share, q, `${at}T11:00:00Z`]);
      };
      const giveA = await rx(self, addDays(today, -40), 1, 'أملوديبين 5 مغ', 2, 'RX-48210001');
      await giveA(1, 1, addDays(today, -39));
      // الحصة الثالثة مفتوحة اليوم: موعدها بعد 5 أيام
      const start = addMonths(addDays(today, 5), -2);
      const giveM = await rx(ahmed, start, 6, 'ميتفورمين 500 مغ', 1, 'RX-51400002');
      await giveM(1, 1, start);
      await giveM(2, 1, addDays(addMonths(start, 1), -3));

      const labOrder = async (p: string, m: string, number: string, tests: [string, string, string?][], days: number) => {
        const sent = tests.every((t) => t[2]);
        const at = `${addDays(today, -days)}T12:00:00Z`;
        const id = await row(
          `INSERT INTO lab_orders (number, patient_id, membership_id, status, lab_membership, received_at, sent_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$6,$7) RETURNING id`,
          [number, p, m, sent ? 'sent' : 'ordered', sent ? lab : null, sent ? at : null, at]);
        for (const [i, [name, unit, value]] of tests.entries()) {
          const t = await row('INSERT INTO lab_tests (order_id, position, name, unit) VALUES ($1,$2,$3,$4) RETURNING id', [id, i, name, unit]);
          if (value) await c.query('INSERT INTO lab_results (test_id, value, membership_id) VALUES ($1,$2,$3)', [t, value, lab]);
        }
      };
      await labOrder(ahmed, mohamed, 'LB-33010001', [['سكر الدم الصائم', 'غ/ل', '1.18']], 1);
      await labOrder(self, mohamed, 'LB-33070002', [['تعداد الدم الكامل', ''], ['سكر الدم الصائم', 'غ/ل']], 0);

      for (const [f, drug, state] of [[nour, 'ميتفورمين 500 مغ', 'available'], [salam, 'ميتفورمين 500 مغ', 'low'], [nour, 'أملوديبين 5 مغ', 'out'], [salam, 'أملوديبين 5 مغ', 'available']]) {
        await c.query('INSERT INTO pharmacy_stock (facility_id, drug_key, drug, state) VALUES ($1,$2,$3,$4)', [f, drugKey(drug), drug, state]);
      }
      const appt = (p: string, date: string, time: string | null, queue: number | null, status: string) =>
        c.query('INSERT INTO appointments (membership_id, patient_id, date, time, queue_no, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [aicha, p, date, time, queue, status, maryam]);
      await appt(self, today, null, 1, 'arrived');
      await appt(ahmed, addDays(today, 1), '09:30', null, 'pending');
      await appt(sidi, addDays(today, 3), '10:00', null, 'confirmed');
    });
  }
}

@ApiExcludeController()
@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}
  @Public() @Get('sms') sms() { return this.demo.sms.outbox; }
  @Public() @HttpCode(200) @Post('login')
  async login(@Body() dto: WhoDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.demo.login(dto.who);
    setSessionCookie(res, r.token);
    return r;
  }
}
