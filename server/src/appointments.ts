import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable,
  NotFoundException, Param, ParseUUIDPipe, Post, Put, Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsUUID, Matches, Max, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { AccessService } from './access';
import { audit } from './audit';
import { clock } from './clock';
import { Db, isDuplicate, Queryable } from './db';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { CreatePatientDto, PatientsService } from './patients';
import { IsPhone, Text } from './phone';
import { addDays } from './shares';

const BOOKING_DAYS = 60;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class DirectoryQuery {
  @IsOptional() @MaxLength(80) q?: string;
  @IsOptional() @MaxLength(80) specialty?: string;
  @IsOptional() @MaxLength(80) area?: string;
}
class DateQuery {
  @Matches(DATE) @IsISO8601({ strict: true }) date: string;
}
class ClinicQuery extends DateQuery {
  @IsUUID() doctorId: string;
}
class SlotDto {
  @Matches(DATE) @IsISO8601({ strict: true }) date: string;
  @Matches(TIME) time: string;
}
class BookDto extends SlotDto {
  @IsUUID() doctorId: string;
  @IsUUID() patientId: string;
}
class StatusDto {
  @IsIn(['confirmed', 'arrived', 'done', 'cancelled', 'no_show']) status: 'confirmed' | 'arrived' | 'done' | 'cancelled' | 'no_show';
}
class NewPatientDto extends CreatePatientDto {
  @IsPhone() phone: string;
}
class WalkInDto {
  @IsUUID() doctorId: string;
  @IsOptional() @IsUUID() patientId?: string;
  @IsOptional() @ValidateNested() @Type(() => NewPatientDto) newPatient?: NewPatientDto;
}
class FindDto {
  @Text(30) text: string;
}
class DayDto {
  @IsInt() @Min(0) @Max(6) weekday: number;
  @Matches(TIME) opens: string;
  @Matches(TIME) closes: string;
}
class HoursDto {
  @IsInt() @Min(10) @Max(120) slotMinutes: number;
  @IsArray() @ArrayMaxSize(7) @ArrayUnique((d: DayDto) => d.weekday) @ValidateNested({ each: true }) @Type(() => DayDto) days: DayDto[];
}
class LeaveDto {
  @Matches(DATE) @IsISO8601({ strict: true }) from: string;
  @Matches(DATE) @IsISO8601({ strict: true }) to: string;
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clockTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** انتقالات الحالة المسموحة للعيادة */
const NEXT: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['arrived', 'cancelled', 'no_show', 'done'],
  arrived: ['done', 'cancelled'],
};

@Injectable()
export class AppointmentsService {
  constructor(private readonly db: Db, private readonly access: AccessService, private readonly patients: PatientsService) {}

  // ---------- الأوقات المتاحة ----------

  private async freeSlots(q: Queryable, doctorIds: string[], from: string, to: string) {
    const { rows: hours } = await q.query('SELECT * FROM doctor_hours WHERE membership_id = ANY($1::uuid[])', [doctorIds]);
    const { rows: leaves } = await q.query(
      'SELECT * FROM doctor_leaves WHERE membership_id = ANY($1::uuid[]) AND to_date >= $2 AND from_date <= $3', [doctorIds, from, to]);
    const { rows: taken } = await q.query(
      `SELECT membership_id, date, time FROM appointments WHERE membership_id = ANY($1::uuid[]) AND date BETWEEN $2 AND $3
       AND status <> 'cancelled' AND time IS NOT NULL`, [doctorIds, from, to]);
    const busy = new Set(taken.map((t) => `${t.membership_id} ${t.date} ${t.time}`));
    const today = clock.today();
    const now = clock.time();
    return (doctorId: string, date: string): string[] => {
      const day = hours.find((h) => h.membership_id === doctorId && h.weekday === weekday(date));
      if (!day || date < today || leaves.some((l) => l.membership_id === doctorId && l.from_date <= date && date <= l.to_date)) return [];
      const out: string[] = [];
      for (let m = minutes(day.opens); m + day.slot_minutes <= minutes(day.closes); m += day.slot_minutes) {
        const t = clockTime(m);
        if ((date > today || t > now) && !busy.has(`${doctorId} ${date} ${t}`)) out.push(t);
      }
      return out;
    };
  }

  async directory(query: DirectoryQuery) {
    const like = (s?: string) => (s?.trim() ? `%${s.trim().replace(/[\\%_]/g, '\\$&')}%` : null);
    const doctors = await this.db.all(
      `SELECT m.id, m.display_name AS name, m.specialty, f.name AS facility, f.area
       FROM memberships m JOIN facilities f ON f.id = m.facility_id
       WHERE m.role = 'doctor' AND m.status = 'active' AND f.status = 'active'
         AND ($1::text IS NULL OR m.display_name ILIKE $1 OR m.specialty ILIKE $1 OR f.name ILIKE $1)
         AND ($2::text IS NULL OR m.specialty = $2) AND ($3::text IS NULL OR f.area = $3)
       ORDER BY m.display_name LIMIT 60`, [like(query.q), query.specialty || null, query.area || null]);
    const from = clock.today();
    const free = await this.freeSlots(this.db.pool, doctors.map((d) => d.id), from, addDays(from, 13));
    const filters = await this.db.all(
      `SELECT DISTINCT m.specialty, f.area FROM memberships m JOIN facilities f ON f.id = m.facility_id
       WHERE m.role = 'doctor' AND m.status = 'active' AND f.status = 'active'`);
    return {
      specialties: [...new Set(filters.map((x) => x.specialty).filter(Boolean))].sort(),
      areas: [...new Set(filters.map((x) => x.area))].sort(),
      doctors: doctors.map((d) => {
        for (let i = 0; i < 14; i++) {
          const date = addDays(from, i);
          const time = free(d.id, date)[0];
          if (time) return { ...d, next: { date, time } };
        }
        return { ...d, next: null };
      }),
    };
  }

  async slots(doctorId: string, from: string) {
    const start = from < clock.today() ? clock.today() : from;
    const free = await this.freeSlots(this.db.pool, [doctorId], start, addDays(start, 6));
    return Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((date) => ({ date, times: free(doctorId, date) }));
  }

  private async assertFree(q: Queryable, doctorId: string, slot: SlotDto) {
    const { rowCount } = await q.query(
      `SELECT 1 FROM memberships m JOIN facilities f ON f.id = m.facility_id
       WHERE m.id = $1 AND m.role = 'doctor' AND m.status = 'active' AND f.status = 'active'`, [doctorId]);
    if (!rowCount) throw new NotFoundException('الطبيب غير موجود');
    if (slot.date > addDays(clock.today(), BOOKING_DAYS)) throw new BadRequestException('لا يمكن الحجز في هذا التاريخ');
    const free = await this.freeSlots(q, [doctorId], slot.date, slot.date);
    if (!free(doctorId, slot.date).includes(slot.time)) throw new ConflictException('هذا الوقت لم يعد متاحًا');
  }

  private conflict(e: unknown): never {
    if (isDuplicate(e)) {
      const twice = (e as { constraint?: string }).constraint === 'one_visit_a_day';
      throw new ConflictException(twice ? 'لهذا المريض موعد في اليوم نفسه' : 'هذا الوقت لم يعد متاحًا');
    }
    throw e;
  }

  // ---------- المريض ----------

  private readonly select = `SELECT a.id, a.date, a.time, a.queue_no AS "queueNo", a.status, a.patient_id AS "patientId",
      p.full_name AS "patientName", m.id AS "doctorId", m.display_name AS doctor, m.specialty, f.name AS facility, f.area
    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN memberships m ON m.id = a.membership_id
    JOIN facilities f ON f.id = m.facility_id`;

  mine(actor: Actor) {
    return this.db.all(
      `${this.select} JOIN patient_guardians g ON g.patient_id = a.patient_id AND g.user_id = $1
       WHERE a.date >= $2 AND a.status IN ('pending','confirmed','arrived') ORDER BY a.date, a.time NULLS FIRST`,
      [actor.userId, clock.today()]);
  }

  async book(actor: Actor, dto: BookDto) {
    return this.db.tx(async (c) => {
      await this.access.assertGuardian(c, actor, dto.patientId);
      await c.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [actor.userId]);
      const { rows: [{ n }] } = await c.query(
        `SELECT count(*)::int AS n FROM appointments WHERE created_by = $1 AND date >= $2 AND status IN ('pending','confirmed')`,
        [actor.userId, clock.today()]);
      if (n >= 10) throw new ConflictException('لديك مواعيد كثيرة قادمة. ألغِ واحدًا أولًا');
      await this.assertFree(c, dto.doctorId, dto);
      const { rows: [a] } = await c.query(
        `INSERT INTO appointments (membership_id, patient_id, date, time, status, created_by) VALUES ($1,$2,$3,$4,'pending',$5) RETURNING id, status`,
        [dto.doctorId, dto.patientId, dto.date, dto.time, actor.userId]);
      return a;
    }).catch((e) => this.conflict(e));
  }

  private async lockMine(q: Queryable, actor: Actor, id: string) {
    const { rows: [a] } = await q.query(
      `SELECT a.* FROM appointments a JOIN patient_guardians g ON g.patient_id = a.patient_id AND g.user_id = $2
       WHERE a.id = $1 FOR UPDATE OF a`, [id, actor.userId]);
    if (!a) throw new NotFoundException('الموعد غير موجود');
    if (!['pending', 'confirmed'].includes(a.status) || a.date < clock.today()) throw new ConflictException('لا يمكن تغيير هذا الموعد');
    return a;
  }

  move(actor: Actor, id: string, dto: SlotDto) {
    return this.db.tx(async (c) => {
      const a = await this.lockMine(c, actor, id);
      if (!a.time) throw new ConflictException('لا يمكن تغيير هذا الموعد');
      await this.assertFree(c, a.membership_id, dto);
      await c.query(`UPDATE appointments SET date = $2, time = $3, status = 'pending', reminded_at = NULL WHERE id = $1`, [id, dto.date, dto.time]);
      return { id, status: 'pending' };
    }).catch((e) => this.conflict(e));
  }

  cancelMine(actor: Actor, id: string) {
    return this.db.tx(async (c) => {
      await this.lockMine(c, actor, id);
      await c.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [id]);
    });
  }

  // ---------- العيادة ----------

  /** الطبيب يدير مواعيده، والسكرتيرة مواعيد أطباء عيادتها */
  private async assertClinic(q: Queryable, actor: Actor, doctorId: string) {
    const m = actor.membership!;
    if (m.role === 'doctor' && m.id !== doctorId) throw new ForbiddenException('ليست لديك هذه الصلاحية');
    const { rowCount } = await q.query(
      `SELECT 1 FROM memberships WHERE id = $1 AND facility_id = $2 AND role = 'doctor' AND status = 'active'`, [doctorId, m.facilityId]);
    if (!rowCount) throw new NotFoundException('الطبيب غير موجود');
  }

  clinicDoctors(actor: Actor) {
    const m = actor.membership!;
    return this.db.all(
      `SELECT id, display_name AS name, specialty FROM memberships WHERE facility_id = $1 AND role = 'doctor' AND status = 'active'
       AND ($2::uuid IS NULL OR id = $2) ORDER BY display_name`, [m.facilityId, m.role === 'doctor' ? m.id : null]);
  }

  async clinicDay(actor: Actor, q: ClinicQuery) {
    await this.assertClinic(this.db.pool, actor, q.doctorId);
    return this.db.all(
      `SELECT a.id, a.time, a.queue_no AS "queueNo", a.status, a.patient_id AS "patientId", p.full_name AS "patientName",
         p.health_no AS "healthNo", extract(year FROM age(p.birth_date))::int AS age,
         (SELECT u.phone FROM patient_guardians g JOIN users u ON u.id = g.user_id WHERE g.patient_id = p.id ORDER BY g.created_at LIMIT 1) AS phone
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.membership_id = $1 AND a.date = $2 AND a.status <> 'cancelled' ORDER BY a.time NULLS LAST, a.queue_no`, [q.doctorId, q.date]);
  }

  async setStatus(actor: Actor, id: string, status: StatusDto['status']) {
    const a = await this.db.tx(async (c) => {
      const { rows: [row] } = await c.query(
        `SELECT a.*, m.display_name AS doctor FROM appointments a JOIN memberships m ON m.id = a.membership_id WHERE a.id = $1 FOR UPDATE OF a`, [id]);
      if (!row) throw new NotFoundException('الموعد غير موجود');
      await this.assertClinic(c, actor, row.membership_id);
      if (!NEXT[row.status]?.includes(status)) throw new ConflictException('لا يمكن تغيير حالة هذا الموعد');
      await c.query('UPDATE appointments SET status = $2 WHERE id = $1', [id, status]);
      await audit(c, actor, { action: `appointment.${status}`, targetType: 'appointment', targetId: id });
      return row;
    });
    const at = a.time ? `${a.date} الساعة ${a.time}` : a.date;
    if (status === 'confirmed') await this.access.notify(a.patient_id, `تأكد موعدك مع ${a.doctor} يوم ${at}.`);
    if (status === 'cancelled') await this.access.notify(a.patient_id, `أُلغي موعدك مع ${a.doctor} يوم ${at}. يمكنك حجز موعد آخر.`);
  }

  /** بحث السكرتيرة: برقم صحي كامل أو رقم هاتف كامل، لا بالاسم */
  async find(actor: Actor, text: string) {
    await audit(this.db.pool, actor, { action: 'clinic.find' });
    const phone = text.replace(/[\s().-]/g, '').replace(/^00/, '+');
    return this.db.all(
      `SELECT DISTINCT p.id, p.health_no AS "healthNo", p.full_name AS "fullName", extract(year FROM age(p.birth_date))::int AS age
       FROM patients p JOIN patient_guardians g ON g.patient_id = p.id JOIN users u ON u.id = g.user_id
       WHERE p.health_no = upper($1) OR u.phone = $2 LIMIT 20`, [text.trim(), /^\d{8}$/.test(phone) ? `+222${phone}` : phone]);
  }

  async walkIn(actor: Actor, dto: WalkInDto) {
    if (!dto.patientId === !dto.newPatient) throw new BadRequestException('اختر المريض أو أضف مريضًا جديدًا');
    let added = false;
    const result = await this.db.tx(async (c) => {
      await this.assertClinic(c, actor, dto.doctorId);
      // قفل الطبيب يجعل أرقام الدور متتابعة
      await c.query('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE', [dto.doctorId]);
      let patientId = dto.patientId;
      if (dto.newPatient) {
        const p = dto.newPatient;
        await c.query('INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO NOTHING', [p.phone]);
        const { rows: [u] } = await c.query('SELECT id FROM users WHERE phone = $1', [p.phone]);
        // الهاتف قد يكون لفرد آخر من العائلة
        const { rowCount: hasSelf } = await c.query(`SELECT 1 FROM patient_guardians WHERE user_id = $1 AND relation = 'self'`, [u.id]);
        patientId = await this.patients.insert(c, u.id, { ...p, relation: hasSelf && p.relation === 'self' ? 'other' : p.relation }, actor);
        added = true;
      } else {
        const { rowCount } = await c.query('SELECT 1 FROM patients WHERE id = $1', [patientId]);
        if (!rowCount) throw new NotFoundException('الملف غير موجود');
      }
      const { rows: [{ n }] } = await c.query(
        'SELECT coalesce(max(queue_no), 0)::int + 1 AS n FROM appointments WHERE membership_id = $1 AND date = $2', [dto.doctorId, clock.today()]);
      const { rows: [a] } = await c.query(
        `INSERT INTO appointments (membership_id, patient_id, date, queue_no, status, created_by) VALUES ($1,$2,$3,$4,'arrived',$5) RETURNING id`,
        [dto.doctorId, patientId, clock.today(), n, actor.userId]);
      await audit(c, actor, { action: 'appointment.walk_in', targetType: 'appointment', targetId: a.id });
      return { id: a.id, queueNo: n, patientId: patientId! };
    }).catch((e) => this.conflict(e));
    if (added) await this.access.notify(result.patientId, 'أضافتك العيادة إلى المنصة الصحية. ادخل برقم هاتفك لترى ملفك ووصفاتك.');
    return result;
  }

  // ---------- أوقات الطبيب ----------

  async hours(actor: Actor) {
    const days = await this.db.all(
      'SELECT weekday, opens, closes, slot_minutes AS "slotMinutes" FROM doctor_hours WHERE membership_id = $1 ORDER BY weekday', [actor.membership!.id]);
    const leaves = await this.db.all(
      'SELECT id, from_date AS "from", to_date AS "to" FROM doctor_leaves WHERE membership_id = $1 AND to_date >= $2 ORDER BY from_date',
      [actor.membership!.id, clock.today()]);
    return { slotMinutes: days[0]?.slotMinutes ?? 30, days: days.map(({ slotMinutes, ...d }) => d), leaves };
  }

  async setHours(actor: Actor, dto: HoursDto) {
    if (dto.days.some((d) => d.opens >= d.closes)) throw new BadRequestException('وقت النهاية يجب أن يكون بعد البداية');
    await this.db.tx(async (c) => {
      await c.query('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE', [actor.membership!.id]);
      await c.query('DELETE FROM doctor_hours WHERE membership_id = $1', [actor.membership!.id]);
      for (const d of dto.days) {
        await c.query('INSERT INTO doctor_hours (membership_id, weekday, opens, closes, slot_minutes) VALUES ($1,$2,$3,$4,$5)',
          [actor.membership!.id, d.weekday, d.opens, d.closes, dto.slotMinutes]);
      }
    });
    return this.hours(actor);
  }

  /** يعيد عدد المواعيد المحجوزة داخل الإجازة، ليتصل بها الطبيب أو السكرتيرة */
  async addLeave(actor: Actor, dto: LeaveDto) {
    if (dto.from > dto.to || dto.to < clock.today()) throw new BadRequestException('تاريخ الإجازة غير صحيح');
    await this.db.all('INSERT INTO doctor_leaves (membership_id, from_date, to_date) VALUES ($1,$2,$3)', [actor.membership!.id, dto.from, dto.to]);
    const row = await this.db.one(
      `SELECT count(*)::int AS n FROM appointments WHERE membership_id = $1 AND date BETWEEN $2 AND $3 AND status IN ('pending','confirmed')`,
      [actor.membership!.id, dto.from, dto.to]);
    return { affected: row.n };
  }

  async removeLeave(actor: Actor, id: string) {
    const r = await this.db.one('DELETE FROM doctor_leaves WHERE id = $1 AND membership_id = $2 RETURNING id', [id, actor.membership!.id]);
    if (!r) throw new NotFoundException('غير موجود');
  }

  /** تذكير قبل الموعد بيوم. يُشغَّل مع تذكير الدواء. */
  async remind(): Promise<number> {
    const rows = await this.db.all(
      `SELECT a.id, a.patient_id, a.time, m.display_name AS doctor FROM appointments a JOIN memberships m ON m.id = a.membership_id
       WHERE a.date = $1 AND a.status = 'confirmed' AND a.reminded_at IS NULL`, [addDays(clock.today(), 1)]);
    let sent = 0;
    for (const a of rows) {
      const claimed = await this.db.one('UPDATE appointments SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL RETURNING id', [a.id]);
      if (!claimed) continue;
      if (await this.access.notify(a.patient_id, `تذكير: موعدك غدًا مع ${a.doctor} الساعة ${a.time}.`)) sent++;
      else await this.db.all('UPDATE appointments SET reminded_at = NULL WHERE id = $1', [a.id]);
    }
    return sent;
  }
}

@ApiTags('المواعيد')
@Controller()
export class AppointmentsController {
  constructor(private readonly appts: AppointmentsService) {}

  @SignedIn() @Get('doctors')
  directory(@Query() q: DirectoryQuery) { return this.appts.directory(q); }
  @SignedIn() @Get('doctors/:id/slots')
  slots(@Param('id', ParseUUIDPipe) id: string, @Query() q: DateQuery) { return this.appts.slots(id, q.date); }

  @SignedIn() @Get('appointments')
  mine(@CurrentActor() a: Actor) { return this.appts.mine(a); }
  @SignedIn() @Post('appointments')
  book(@CurrentActor() a: Actor, @Body() dto: BookDto) { return this.appts.book(a, dto); }
  @SignedIn() @Put('appointments/:id')
  move(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SlotDto) { return this.appts.move(a, id, dto); }
  @SignedIn() @HttpCode(204) @Delete('appointments/:id')
  cancel(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.appts.cancelMine(a, id); }

  @Member('appointment.manage') @Get('clinic/doctors')
  clinicDoctors(@CurrentActor() a: Actor) { return this.appts.clinicDoctors(a); }
  @Member('appointment.manage') @Get('clinic/appointments')
  day(@CurrentActor() a: Actor, @Query() q: ClinicQuery) { return this.appts.clinicDay(a, q); }
  @Member('appointment.manage') @HttpCode(204) @Post('clinic/appointments/:id/status')
  status(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) { return this.appts.setStatus(a, id, dto.status); }
  @Member('appointment.manage') @Throttle({ default: { limit: 40, ttl: 60_000 } }) @HttpCode(200) @Post('clinic/find')
  find(@CurrentActor() a: Actor, @Body() dto: FindDto) { return this.appts.find(a, dto.text); }
  @Member('appointment.manage') @Post('clinic/walk-in')
  walkIn(@CurrentActor() a: Actor, @Body() dto: WalkInDto) { return this.appts.walkIn(a, dto); }

  @Member('record.write') @Get('hours')
  hours(@CurrentActor() a: Actor) { return this.appts.hours(a); }
  @Member('record.write') @Put('hours')
  setHours(@CurrentActor() a: Actor, @Body() dto: HoursDto) { return this.appts.setHours(a, dto); }
  @Member('record.write') @Post('hours/leaves')
  addLeave(@CurrentActor() a: Actor, @Body() dto: LeaveDto) { return this.appts.addLeave(a, dto); }
  @Member('record.write') @HttpCode(204) @Delete('hours/leaves/:id')
  removeLeave(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.appts.removeLeave(a, id); }
}
