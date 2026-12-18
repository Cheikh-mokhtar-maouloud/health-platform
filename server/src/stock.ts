import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AccessService } from './access';
import { audit } from './audit';
import { Db, isDuplicate } from './db';
import { drugKey } from './drugs';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { Text } from './phone';

class StockDto {
  @Text(160) drug: string;
  @IsIn(['available', 'low', 'out']) state: 'available' | 'low' | 'out';
}
class DrugQuery {
  @Text(160) drug: string;
}
class NoteDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@Injectable()
export class StockService {
  constructor(private readonly db: Db, private readonly access: AccessService) {}

  mine(actor: Actor) {
    return this.db.all('SELECT drug, state, updated_at AS "updatedAt" FROM pharmacy_stock WHERE facility_id = $1 ORDER BY drug', [actor.membership!.facilityId]);
  }

  async set(actor: Actor, dto: StockDto) {
    const key = drugKey(dto.drug);
    if (!key) throw new BadRequestException('اكتب اسم الدواء');
    await this.db.all(
      `INSERT INTO pharmacy_stock (facility_id, drug_key, drug, state) VALUES ($1,$2,$3,$4)
       ON CONFLICT (facility_id, drug_key) DO UPDATE SET drug = EXCLUDED.drug, state = EXCLUDED.state, updated_at = now()`,
      [actor.membership!.facilityId, key, dto.drug, dto.state]);
  }

  async remove(actor: Actor, drug: string) {
    await this.db.all('DELETE FROM pharmacy_stock WHERE facility_id = $1 AND drug_key = $2', [actor.membership!.facilityId, drugKey(drug)]);
  }

  /** المتوفر أولًا، ثم الأحدث */
  search(drug: string) {
    return this.db.all(
      `SELECT f.name, f.area, s.drug, s.state, s.updated_at AS "updatedAt" FROM pharmacy_stock s JOIN facilities f ON f.id = s.facility_id
       WHERE s.drug_key = $1 AND f.status = 'active' ORDER BY array_position(ARRAY['available','low','out'], s.state), s.updated_at DESC LIMIT 50`,
      [drugKey(drug)]);
  }

  history(actor: Actor) {
    return this.db.all(
      `SELECT d.created_at AS at, k.number, d.share_no AS "shareNo", i.drug, d.quantity FROM dispensations d
       JOIN prescription_items i ON i.id = d.item_id JOIN memberships m ON m.id = d.membership_id
       JOIN prescription_codes k ON k.prescription_id = d.prescription_id AND k.active
       WHERE m.facility_id = $1 AND d.created_at > now() - interval '7 days' ORDER BY d.created_at DESC LIMIT 200`, [actor.membership!.facilityId]);
  }

  // ---------- رسائل إلى الطبيب ----------

  private async ask(actor: Actor, id: string, kind: 'not_found' | 'early', note?: string) {
    try {
      await this.db.all('INSERT INTO doctor_requests (prescription_id, kind, note, created_by) VALUES ($1,$2,$3,$4)', [id, kind, note?.trim() ?? '', actor.userId]);
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException('أُرسل هذا الطلب إلى الطبيب من قبل');
      throw e;
    }
  }

  async askAsGuardian(actor: Actor, patientId: string, id: string, note?: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    const r = await this.db.one('SELECT 1 FROM prescriptions WHERE id = $1 AND patient_id = $2 AND stopped_at IS NULL', [id, patientId]);
    if (!r) throw new NotFoundException('الوصفة غير موجودة');
    await this.ask(actor, id, 'not_found', note);
  }

  /** الصيدلية تطلب حصة مبكرة بعد أن فحصت الوصفة */
  async askAsPharmacy(actor: Actor, number: string, note?: string) {
    const k = await this.db.one(
      `SELECT k.prescription_id AS id, r.patient_id FROM prescription_codes k JOIN prescriptions r ON r.id = k.prescription_id
       WHERE k.number = $1 AND k.active AND r.stopped_at IS NULL`, [number.trim().toUpperCase()]);
    if (!k) throw new NotFoundException('الوصفة غير موجودة');
    await this.ask(actor, k.id, 'early', note);
    await audit(this.db.pool, actor, { action: 'prescription.ask_early', targetType: 'patient', targetId: k.patient_id });
  }

  requests(actor: Actor) {
    return this.db.all(
      `SELECT q.id, q.kind, q.note, q.created_at AS "createdAt", r.id AS "prescriptionId", p.full_name AS "patientName", p.health_no AS "healthNo",
         (SELECT string_agg(i.drug, '، ' ORDER BY i.position) FROM prescription_items i WHERE i.prescription_id = r.id) AS drugs
       FROM doctor_requests q JOIN prescriptions r ON r.id = q.prescription_id JOIN patients p ON p.id = r.patient_id
       WHERE r.membership_id = $1 AND q.handled_at IS NULL ORDER BY q.created_at`, [actor.membership!.id]);
  }

  async handled(actor: Actor, id: string) {
    const r = await this.db.one(
      `UPDATE doctor_requests q SET handled_at = now() FROM prescriptions r
       WHERE q.id = $1 AND r.id = q.prescription_id AND r.membership_id = $2 AND q.handled_at IS NULL RETURNING q.id`, [id, actor.membership!.id]);
    if (!r) throw new NotFoundException('غير موجود');
  }
}

@ApiTags('توفر الدواء')
@Controller()
export class StockController {
  constructor(private readonly stock: StockService) {}

  @SignedIn() @Get('stock')
  search(@Query() q: DrugQuery) { return this.stock.search(q.drug); }
  @Member('prescription.dispense') @Get('pharmacy/stock')
  mine(@CurrentActor() a: Actor) { return this.stock.mine(a); }
  @Member('prescription.dispense') @HttpCode(204) @Put('pharmacy/stock')
  set(@CurrentActor() a: Actor, @Body() dto: StockDto) { return this.stock.set(a, dto); }
  @Member('prescription.dispense') @HttpCode(204) @Delete('pharmacy/stock')
  remove(@CurrentActor() a: Actor, @Query() q: DrugQuery) { return this.stock.remove(a, q.drug); }
  @Member('prescription.dispense') @Get('pharmacy/history')
  history(@CurrentActor() a: Actor) { return this.stock.history(a); }
  @Member('prescription.dispense') @HttpCode(204) @Post('pharmacy/ask/:number')
  askEarly(@CurrentActor() a: Actor, @Param('number') n: string, @Body() dto: NoteDto) { return this.stock.askAsPharmacy(a, n, dto.note); }

  @SignedIn() @HttpCode(204) @Post('patients/:id/prescriptions/:rxId/not-found')
  notFound(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) p: string, @Param('rxId', ParseUUIDPipe) rx: string, @Body() dto: NoteDto) {
    return this.stock.askAsGuardian(a, p, rx, dto.note);
  }
  @Member('prescription.write') @Get('doctor-requests')
  requests(@CurrentActor() a: Actor) { return this.stock.requests(a); }
  @Member('prescription.write') @HttpCode(204) @Post('doctor-requests/:id/handled')
  handled(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.stock.handled(a, id); }
}
