import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { randomInt } from 'node:crypto';
import { AccessService } from './access';
import { audit } from './audit';
import { decrypt, encrypt } from './crypto';
import { Db, Queryable } from './db';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { Text } from './phone';

const MAX_PDF = 5 * 1024 * 1024;

class TestDto {
  @Text(120) name: string;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
}
class OrderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => TestDto) tests: TestDto[];
}
class NumberDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^LB-\d{8}$/, { message: 'رقم الطلب غير صحيح' }) number: string;
}
class ResultDto {
  @IsUUID() testId: string;
  @Text(300) value: string;
}
class PdfDto {
  @Text(120) name: string;
  @IsString() @MaxLength(Math.ceil(MAX_PDF / 3) * 4) base64: string;
}
class ResultsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ArrayUnique((r: ResultDto) => r.testId)
  @ValidateNested({ each: true }) @Type(() => ResultDto) results: ResultDto[];
  @IsOptional() @ValidateNested() @Type(() => PdfDto) file?: PdfDto;
}
class FixDto extends ResultDto {
  @Text(300) reason: string;
}
class SeenDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

@Injectable()
export class LabsService {
  constructor(private readonly db: Db, private readonly access: AccessService) {}

  private async load(q: Queryable, where: string, params: unknown[]) {
    const { rows } = await q.query(
      `SELECT o.id, o.number, o.status, o.patient_id AS "patientId", o.created_at AS "createdAt", o.received_at AS "receivedAt",
         o.sent_at AS "sentAt", o.seen_at AS "seenAt", o.doctor_note AS "doctorNote", m.display_name AS doctor, lf.name AS lab,
         p.full_name AS "patientName", extract(year FROM age(p.birth_date))::int AS age,
         (SELECT x.name FROM lab_files x WHERE x.order_id = o.id) AS "fileName",
         (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'unit', t.unit, 'results',
            coalesce((SELECT json_agg(json_build_object('value', r.value, 'reason', r.reason, 'createdAt', r.created_at) ORDER BY r.created_at)
              FROM lab_results r WHERE r.test_id = t.id), '[]')) ORDER BY t.position) FROM lab_tests t WHERE t.order_id = o.id) AS tests
       FROM lab_orders o JOIN memberships m ON m.id = o.membership_id JOIN patients p ON p.id = o.patient_id
       LEFT JOIN memberships lm ON lm.id = o.lab_membership LEFT JOIN facilities lf ON lf.id = lm.facility_id
       WHERE ${where} ORDER BY o.created_at DESC LIMIT 200`, params);
    return rows.map((o) => ({
      ...o,
      // آخر سطر هو النتيجة الصالحة، وما قبله يبقى ظاهرًا
      tests: o.tests.map((t: any) => ({ id: t.id, name: t.name, unit: t.unit, value: t.results.at(-1)?.value ?? null, history: t.results.slice(0, -1), reason: t.results.at(-1)?.reason ?? null })),
    }));
  }

  list(q: Queryable, patientId: string) {
    return this.load(q, 'o.patient_id = $1', [patientId]);
  }

  order(actor: Actor, patientId: string, dto: OrderDto) {
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      let row: any;
      for (let i = 0; i < 5 && !row; i++) {
        ({ rows: [row] } = await c.query(
          'INSERT INTO lab_orders (number, patient_id, membership_id) VALUES ($1,$2,$3) ON CONFLICT (number) DO NOTHING RETURNING id, number',
          [`LB-${randomInt(10_000_000, 100_000_000)}`, patientId, actor.membership!.id]));
      }
      if (!row) throw new Error('Could not allocate a lab number');
      for (const [i, t] of dto.tests.entries()) {
        await c.query('INSERT INTO lab_tests (order_id, position, name, unit) VALUES ($1,$2,$3,$4)', [row.id, i, t.name, t.unit?.trim() ?? '']);
      }
      await audit(c, actor, { action: 'lab.order', targetType: 'patient', targetId: patientId, detail: { orderId: row.id } });
      return row;
    });
  }

  // ---------- المختبر: يرى الطلب فقط، لا الملف ----------

  async find(actor: Actor, number: string) {
    const [o] = await this.load(this.db.pool, 'o.number = $1', [number]);
    if (!o) throw new NotFoundException('لا يوجد طلب بهذا الرقم');
    if (o.status !== 'ordered') await this.assertOurs(this.db.pool, actor, o.id);
    await audit(this.db.pool, actor, { action: 'lab.check', targetType: 'patient', targetId: o.patientId, detail: { orderId: o.id } });
    return this.forLab(o);
  }

  private forLab({ doctorNote, seenAt, patientId, ...o }: any) {
    return o;
  }

  private async assertOurs(q: Queryable, actor: Actor, id: string) {
    const { rowCount } = await q.query(
      `SELECT 1 FROM lab_orders o JOIN memberships m ON m.id = o.lab_membership WHERE o.id = $1 AND m.facility_id = $2`,
      [id, actor.membership!.facilityId]);
    if (!rowCount) throw new ConflictException('استلم هذا الطلب مختبر آخر');
  }

  async ours(actor: Actor) {
    const rows = await this.load(this.db.pool,
      `lm.facility_id = $1 AND (o.status = 'received' OR o.sent_at > now() - interval '30 days')`, [actor.membership!.facilityId]);
    return rows.map((o) => this.forLab(o));
  }

  receive(actor: Actor, id: string) {
    return this.db.tx(async (c) => {
      const { rows: [o] } = await c.query(
        `UPDATE lab_orders SET status = 'received', lab_membership = $2, received_at = now() WHERE id = $1 AND status = 'ordered' RETURNING patient_id`,
        [id, actor.membership!.id]);
      if (!o) throw new ConflictException('استُلم هذا الطلب من قبل');
      await audit(c, actor, { action: 'lab.receive', targetType: 'patient', targetId: o.patient_id, detail: { orderId: id } });
    });
  }

  async send(actor: Actor, id: string, dto: ResultsDto) {
    let pdf: Buffer | undefined;
    if (dto.file) {
      pdf = Buffer.from(dto.file.base64, 'base64');
      if (pdf.length > MAX_PDF || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('أرفق ملف PDF أصغر من 5 ميغابايت');
    }
    const patientId = await this.db.tx(async (c) => {
      const { rows: [o] } = await c.query('SELECT status, patient_id FROM lab_orders WHERE id = $1 FOR UPDATE', [id]);
      if (!o) throw new NotFoundException('لا يوجد طلب بهذا الرقم');
      if (o.status === 'ordered') throw new ConflictException('استلم العينة أولًا');
      await this.assertOurs(c, actor, id);
      if (o.status === 'sent') throw new ConflictException('أُرسلت النتيجة من قبل. استعمل التصحيح');
      const { rows: tests } = await c.query('SELECT id FROM lab_tests WHERE order_id = $1', [id]);
      const given = new Map(dto.results.map((r) => [r.testId, r.value]));
      if (given.size !== tests.length || tests.some((t) => !given.has(t.id))) throw new BadRequestException('أكمل كل النتائج');
      for (const [testId, value] of given) {
        await c.query('INSERT INTO lab_results (test_id, value, membership_id) VALUES ($1,$2,$3)', [testId, value, actor.membership!.id]);
      }
      if (pdf) await c.query('INSERT INTO lab_files (order_id, name, sealed) VALUES ($1,$2,$3)', [id, dto.file!.name, encrypt(pdf)]);
      await c.query(`UPDATE lab_orders SET status = 'sent', sent_at = now() WHERE id = $1`, [id]);
      await audit(c, actor, { action: 'lab.send', targetType: 'patient', targetId: o.patient_id, detail: { orderId: id } });
      return o.patient_id as string;
    });
    await this.access.notify(patientId, 'وصلت نتيجة فحص جديدة إلى المنصة الصحية. راجعها مع طبيبك.');
  }

  fix(actor: Actor, id: string, dto: FixDto) {
    return this.db.tx(async (c) => {
      const { rows: [o] } = await c.query(`SELECT patient_id FROM lab_orders WHERE id = $1 AND status = 'sent' FOR UPDATE`, [id]);
      if (!o) throw new NotFoundException('لا توجد نتيجة مرسلة');
      await this.assertOurs(c, actor, id);
      const { rowCount } = await c.query('SELECT 1 FROM lab_tests WHERE id = $1 AND order_id = $2', [dto.testId, id]);
      if (!rowCount) throw new BadRequestException('الفحص ليس في هذا الطلب');
      await c.query('INSERT INTO lab_results (test_id, value, reason, membership_id) VALUES ($1,$2,$3,$4)',
        [dto.testId, dto.value, dto.reason, actor.membership!.id]);
      // يعود إلى الطبيب كنتيجة لم يطلع عليها
      await c.query('UPDATE lab_orders SET seen_at = NULL WHERE id = $1', [id]);
      await audit(c, actor, { action: 'lab.correct', targetType: 'patient', targetId: o.patient_id, detail: { orderId: id } });
    });
  }

  // ---------- الطبيب والمريض ----------

  forDoctor(actor: Actor) {
    return this.load(this.db.pool, `o.membership_id = $1 AND (o.seen_at IS NULL OR o.seen_at > now() - interval '30 days')`, [actor.membership!.id]);
  }

  seen(actor: Actor, id: string, note?: string) {
    return this.db.tx(async (c) => {
      const { rows: [o] } = await c.query(
        `UPDATE lab_orders SET seen_at = now(), doctor_note = coalesce(nullif($3, ''), doctor_note)
         WHERE id = $1 AND membership_id = $2 AND status = 'sent' RETURNING patient_id`, [id, actor.membership!.id, note?.trim() ?? '']);
      if (!o) throw new NotFoundException('لا توجد نتيجة مرسلة');
      await audit(c, actor, { action: 'lab.seen', targetType: 'patient', targetId: o.patient_id, detail: { orderId: id } });
    });
  }

  private async file(id: string) {
    const f = await this.db.one('SELECT name, sealed FROM lab_files WHERE order_id = $1', [id]);
    if (!f) throw new NotFoundException('لا يوجد ملف');
    return { name: f.name, base64: decrypt(f.sealed).toString('base64') };
  }

  async fileForGuardian(actor: Actor, patientId: string, id: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    const o = await this.db.one('SELECT 1 FROM lab_orders WHERE id = $1 AND patient_id = $2', [id, patientId]);
    if (!o) throw new NotFoundException('لا يوجد ملف');
    return this.file(id);
  }

  async fileForDoctor(actor: Actor, id: string) {
    const o = await this.db.one('SELECT patient_id, membership_id FROM lab_orders WHERE id = $1', [id]);
    if (!o) throw new NotFoundException('لا يوجد ملف');
    if (o.membership_id !== actor.membership!.id) await this.access.assertOpen(this.db.pool, actor, o.patient_id);
    await audit(this.db.pool, actor, { action: 'lab.file', targetType: 'patient', targetId: o.patient_id, detail: { orderId: id } });
    return this.file(id);
  }
}

@ApiTags('المختبر')
@Controller()
export class LabsController {
  constructor(private readonly labs: LabsService) {}

  @Member('lab.order') @Post('records/:patientId/lab-orders')
  order(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Body() dto: OrderDto) { return this.labs.order(a, p, dto); }
  @Member('lab.order') @Get('lab-orders')
  forDoctor(@CurrentActor() a: Actor) { return this.labs.forDoctor(a); }
  @Member('lab.order') @HttpCode(204) @Post('lab-orders/:id/seen')
  seen(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SeenDto) { return this.labs.seen(a, id, dto.note); }
  @Member('record.read') @Get('lab-orders/:id/file')
  doctorFile(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.labs.fileForDoctor(a, id); }
  @SignedIn() @Get('patients/:id/lab-orders/:orderId/file')
  guardianFile(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) p: string, @Param('orderId', ParseUUIDPipe) id: string) {
    return this.labs.fileForGuardian(a, p, id);
  }

  @Member('lab.result') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @HttpCode(200) @Post('lab/find')
  find(@CurrentActor() a: Actor, @Body() dto: NumberDto) { return this.labs.find(a, dto.number); }
  @Member('lab.result') @Get('lab/orders')
  ours(@CurrentActor() a: Actor) { return this.labs.ours(a); }
  @Member('lab.result') @HttpCode(204) @Post('lab/orders/:id/receive')
  receive(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.labs.receive(a, id); }
  @Member('lab.result') @HttpCode(204) @Post('lab/orders/:id/results')
  send(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResultsDto) { return this.labs.send(a, id, dto); }
  @Member('lab.result') @HttpCode(204) @Post('lab/orders/:id/correct')
  fix(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FixDto) { return this.labs.fix(a, id, dto); }
}
