import { Controller, Get, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import helmet from 'helmet';
import { join } from 'node:path';
import { AccessController, AccessService } from './access';
import { AuthController, AuthService } from './auth';
import { config } from './config';
import { Db } from './db';
import { AccessGuard, Public } from './guard';
import { AdminController, MembersController, MembersService } from './members';
import { PatientsController, PatientsService } from './patients';
import { PrescriptionsController, PrescriptionsService } from './prescriptions';
import { RecordsController, RecordsService } from './records';
import { SmsSender } from './sms';

@Controller('health')
class HealthController {
  constructor(private readonly db: Db) {}
  @Public() @Get() async check() {
    await this.db.one('SELECT 1');
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ limit: 300, ttl: 60_000 }])],
  controllers: [HealthController, AuthController, PatientsController, MembersController, AdminController, AccessController,
    RecordsController, PrescriptionsController],
  providers: [
    Db, SmsSender, AuthService, PatientsService, MembersService, AccessService, RecordsService,
    PrescriptionsService,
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
  if (!config.production) {
    const doc = new DocumentBuilder().setTitle('المنصة الصحية').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));
  }
  app.use(helmet());
  // صفحة التحقق للصيدلية غير المسجلة: ‎/v
  app.useStaticAssets(join(process.cwd(), 'public'), { extensions: ['html'], index: false });
  return app;
}
