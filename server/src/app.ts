import { Controller, Get, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { json } from 'express';
import helmet from 'helmet';
import { join } from 'node:path';
import { AccessController, AccessService } from './access';
import { AppointmentsController, AppointmentsService } from './appointments';
import { AuthController, AuthService } from './auth';
import { config } from './config';
import { Db } from './db';
import { DemoController, DemoService } from './demo';
import { ExportsController, ExportsService } from './exports';
import { AccessGuard, Public } from './guard';
import { LabsController, LabsService } from './labs';
import { AdminController, MembersController, MembersService } from './members';
import { PatientsController, PatientsService } from './patients';
import { PrescriptionsController, PrescriptionsService } from './prescriptions';
import { RecordsController, RecordsService } from './records';
import { SmsSender } from './sms';
import { StockController, StockService } from './stock';

@Controller('health')
class HealthController {
  constructor(private readonly db: Db) {}
  @Public() @Get() async check() {
    await this.db.one('SELECT 1');
    return { ok: true, demo: config.demo };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ limit: 300, ttl: 60_000 }])],
  controllers: [HealthController, AuthController, PatientsController, MembersController, AdminController, AccessController,
    RecordsController, PrescriptionsController, AppointmentsController, LabsController, ExportsController, StockController,
    ...(config.demo ? [DemoController] : [])],
  providers: [
    Db, SmsSender, AuthService, PatientsService, MembersService, AccessService, RecordsService,
    PrescriptionsService, AppointmentsService, LabsService, ExportsService, StockService,
    ...(config.demo ? [DemoService] : []),
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AppModule {}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.set('trust proxy', config.trustProxy);
  app.enableCors({ origin: config.webOrigin });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  // ملفات PDF من المختبر أكبر من الحد العادي للطلبات
  app.use('/lab/orders', json({ limit: '7mb' }));
  app.useBodyParser('json', { limit: '200kb' });
  if (!config.production) {
    const doc = new DocumentBuilder().setTitle('المنصة الصحية').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));
  }
  app.use(helmet({ contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:', 'blob:'], 'frame-src': ["'self'", 'blob:'],
    // عند التجربة على http دون شهادة
    ...(config.production ? {} : { 'upgrade-insecure-requests': null }) } } }));
  // صفحة التحقق للصيدلية غير المسجلة: ‎/v
  app.useStaticAssets(join(process.cwd(), 'public'), { extensions: ['html'], index: 'index.html' });
  return app;
}
