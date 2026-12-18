import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsISO8601, Matches } from 'class-validator';
import { randomInt } from 'node:crypto';
import { audit } from './audit';
import { clock } from './clock';
import { Db, isDuplicate, Queryable } from './db';
import { Actor, CurrentActor, SignedIn } from './guard';
import { Text } from './phone';

const RELATIONS = ['self', 'child', 'parent', 'spouse', 'other'] as const;

export class CreatePatientDto {
  @Text(120) fullName: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) birthDate: string;
  @IsIn(['female', 'male']) sex: 'female' | 'male';
  @IsIn(RELATIONS) relation: (typeof RELATIONS)[number];
}

const SELECT = `SELECT p.id, p.health_no AS "healthNo", p.full_name AS "fullName", p.birth_date AS "birthDate",
  p.sex, g.relation FROM patients p JOIN patient_guardians g ON g.patient_id = p.id AND g.user_id = $1`;

@Injectable()
export class PatientsService {
  constructor(private readonly db: Db) {}

  list(actor: Actor) {
    return this.db.all(`${SELECT} ORDER BY g.created_at`, [actor.userId]);
  }

  async get(actor: Actor, id: string) {
    const p = await this.db.one(`${SELECT} WHERE p.id = $2`, [actor.userId, id]);
    // الجواب نفسه سواء كان الملف غير موجود أو لشخص آخر
    if (!p) throw new NotFoundException('الملف غير موجود');
    return p;
  }

  /** يضيف ملفًا إلى حساب. تستعمله العائلة، والعيادة عند استقبال مريض جديد. */
  async insert(q: Queryable, ownerId: string, dto: CreatePatientDto, actor: Actor): Promise<string> {
    if (dto.birthDate > clock.today() || dto.birthDate < '1900-01-01') throw new BadRequestException('تاريخ الميلاد غير صحيح');
    await q.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [ownerId]);
    const { rows: [{ n }] } = await q.query('SELECT count(*)::int AS n FROM patient_guardians WHERE user_id = $1', [ownerId]);
    if (n >= 20) throw new ConflictException('بلغ الحساب العائلي الحد الأقصى');
    // رقم عشوائي، حتى لا تُخمَّن أرقام المرضى بالتسلسل
    let row: any;
    for (let i = 0; i < 5 && !row; i++) {
      ({ rows: [row] } = await q.query(
        `INSERT INTO patients (health_no, full_name, birth_date, sex) VALUES ($1,$2,$3,$4) ON CONFLICT (health_no) DO NOTHING RETURNING id`,
        [`MR-${randomInt(10_000_000, 100_000_000)}`, dto.fullName, dto.birthDate, dto.sex]));
    }
    if (!row) throw new Error('Could not allocate a health number');
    await q.query('INSERT INTO patient_guardians (patient_id, user_id, relation) VALUES ($1,$2,$3)', [row.id, ownerId, dto.relation]);
    await audit(q, actor, { action: 'patient.create', targetType: 'patient', targetId: row.id });
    return row.id as string;
  }

  async create(actor: Actor, dto: CreatePatientDto) {
    try {
      return await this.get(actor, await this.db.tx((c) => this.insert(c, actor.userId, dto, actor)));
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException('لديك ملف شخصي من قبل');
      throw e;
    }
  }
}

@ApiTags('المرضى والحساب العائلي')
@SignedIn()
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get() list(@CurrentActor() a: Actor) { return this.patients.list(a); }
  @Get(':id') get(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.patients.get(a, id); }
  @Post() create(@CurrentActor() a: Actor, @Body() dto: CreatePatientDto) { return this.patients.create(a, dto); }
}
