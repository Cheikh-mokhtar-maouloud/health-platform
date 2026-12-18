import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app';
import { AppointmentsService } from '../appointments';
import { PrescriptionsService } from '../prescriptions';

/** شغّله مرة كل يوم من جدولة الخادم (cron). إعادة تشغيله لا ترسل التذكير مرتين. */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const drugs = await app.get(PrescriptionsService).remind();
    const visits = await app.get(AppointmentsService).remind();
    console.log(`reminders sent: ${drugs} medicine, ${visits} appointments`);
  } finally {
    await app.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
