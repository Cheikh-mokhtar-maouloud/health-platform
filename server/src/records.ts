import {
  Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AccessService } from './access';
import { audit } from './audit';
import { Db, isDuplicate, Queryable } from './db';
import { Actor, CurrentActor, Member, SignedIn } from './guard';
import { Text } from './phone';
import { LabsService } from './labs';
import { PrescriptionsService } from './prescriptions';
import { clock } from './clock';

class FactDto {
  @IsIn(['allergy', 'condition']) kind: 'allergy' | 'condition';
  @Text(120) label: string;
}
class VisitDto {
  @Text(300) diagnosis: string;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string;
}
class CorrectionDto {
  @Text(300) diagnosis: string;
  @Text(500) reason: string;
}

@Injectable()
export class RecordsService {
  constructor(
    private readonly db: Db, private readonly access: AccessService, private readonly prescriptions: PrescriptionsService,
    private readonly labs: LabsService,
  ) {}

  private async build(q: Queryable, patientId: string) {
    const { rows: [patient] } = await q.query(
      `SELECT id, health_no AS "healthNo", full_name AS "fullName", birth_date AS "birthDate", sex FROM patients WHERE id = $1`,
      [patientId]);
    const { rows: facts } = await q.query(
      `SELECT x.id, x.kind, x.label, x.created_at AS "createdAt", m.display_name AS "addedBy"
       FROM patient_facts x JOIN memberships m ON m.id = x.added_by
       WHERE x.patient_id = $1 AND x.ended_at IS NULL ORDER BY x.created_at`, [patientId]);
    const { rows: visits } = await q.query(
      `SELECT v.id, v.diagnosis, v.notes, v.created_at AS "createdAt",
         json_build_object('name', m.display_name, 'specialty', m.specialty, 'facility', f.name) AS doctor,
         coalesce((SELECT json_agg(json_build_object('diagnosis', c.diagnosis, 'reason', c.reason, 'createdAt', c.created_at)
           ORDER BY c.created_at) FROM visit_corrections c WHERE c.visit_id = v.id), '[]') AS corrections
       FROM visits v JOIN memberships m ON m.id = v.membership_id JOIN facilities f ON f.id = m.facility_id
       WHERE v.patient_id = $1 ORDER BY v.created_at DESC`, [patientId]);
    return {
      patient,
      allergies: facts.filter((f) => f.kind === 'allergy'),
      conditions: facts.filter((f) => f.kind === 'condition'),
      visits,
      prescriptions: await this.prescriptions.list(q, patientId),
      labs: await this.labs.list(q, patientId),
    };
  }

  forDoctor(actor: Actor, patientId: string) {
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      await audit(c, actor, { action: 'record.read', targetType: 'patient', targetId: patientId });
      return this.build(c, patientId);
    });
  }

  async forGuardian(actor: Actor, patientId: string) {
    await this.access.assertGuardian(this.db.pool, actor, patientId);
    // قائمة المريض تخفي رقم الورقة، حتى لا تُستعمل نسخة ثانية
    return { ...(await this.build(this.db.pool, patientId)), prescriptions: await this.prescriptions.forGuardian(actor, patientId) };
  }

  async addFact(actor: Actor, patientId: string, dto: FactDto) {
    try {
      return await this.db.tx(async (c) => {
        await this.access.assertOpen(c, actor, patientId);
        const { rows: [f] } = await c.query(
          'INSERT INTO patient_facts (patient_id, kind, label, added_by) VALUES ($1,$2,$3,$4) RETURNING id',
          [patientId, dto.kind, dto.label, actor.membership!.id]);
        await audit(c, actor, { action: `record.add_${dto.kind}`, targetType: 'patient', targetId: patientId });
        return f;
      });
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException('مسجل من قبل');
      throw e;
    }
  }

  endFact(actor: Actor, patientId: string, factId: string) {
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      const { rowCount } = await c.query(
        'UPDATE patient_facts SET ended_at = now(), ended_by = $3 WHERE id = $1 AND patient_id = $2 AND ended_at IS NULL',
        [factId, patientId, actor.membership!.id]);
      if (!rowCount) throw new NotFoundException('غير موجود');
      await audit(c, actor, { action: 'record.end_fact', targetType: 'patient', targetId: patientId, detail: { factId } });
    });
  }

  addVisit(actor: Actor, patientId: string, dto: VisitDto) {
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      const { rows: [v] } = await c.query(
        'INSERT INTO visits (patient_id, membership_id, diagnosis, notes) VALUES ($1,$2,$3,$4) RETURNING id',
        [patientId, actor.membership!.id, dto.diagnosis, dto.notes?.trim() ?? '']);
      // الزيارة تنهي موعد اليوم
      await c.query(`UPDATE appointments SET status = 'done' WHERE membership_id = $1 AND patient_id = $2 AND date = $3
        AND status IN ('pending','confirmed','arrived')`, [actor.membership!.id, patientId, clock.today()]);
      await audit(c, actor, { action: 'record.visit', targetType: 'patient', targetId: patientId });
      return v;
    });
  }

  /** الطبيب يصحح ما كتبه هو فقط، ويبقى الأصل */
  correct(actor: Actor, patientId: string, visitId: string, dto: CorrectionDto) {
    return this.db.tx(async (c) => {
      await this.access.assertOpen(c, actor, patientId);
      const { rowCount } = await c.query('SELECT 1 FROM visits WHERE id = $1 AND patient_id = $2 AND membership_id = $3',
        [visitId, patientId, actor.membership!.id]);
      if (!rowCount) throw new NotFoundException('لا توجد زيارة كتبتها بهذا الرقم');
      const { rows: [r] } = await c.query(
        'INSERT INTO visit_corrections (visit_id, diagnosis, reason) VALUES ($1,$2,$3) RETURNING id',
        [visitId, dto.diagnosis, dto.reason]);
      await audit(c, actor, { action: 'record.correct', targetType: 'patient', targetId: patientId });
      return r;
    });
  }
}

@ApiTags('الملف الطبي')
@Controller()
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

  @Member('record.read') @Get('records/:patientId')
  read(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string) { return this.records.forDoctor(a, p); }

  @Member('record.write') @Post('records/:patientId/facts')
  addFact(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Body() dto: FactDto) {
    return this.records.addFact(a, p, dto);
  }

  @Member('record.write') @HttpCode(204) @Delete('records/:patientId/facts/:factId')
  endFact(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Param('factId', ParseUUIDPipe) f: string) {
    return this.records.endFact(a, p, f);
  }

  @Member('record.write') @Post('records/:patientId/visits')
  addVisit(@CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Body() dto: VisitDto) {
    return this.records.addVisit(a, p, dto);
  }

  @Member('record.write') @Post('records/:patientId/visits/:visitId/corrections')
  correct(
    @CurrentActor() a: Actor, @Param('patientId', ParseUUIDPipe) p: string, @Param('visitId', ParseUUIDPipe) v: string,
    @Body() dto: CorrectionDto,
  ) { return this.records.correct(a, p, v, dto); }

  @SignedIn() @Get('patients/:id/record')
  own(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.records.forGuardian(a, id); }
}
