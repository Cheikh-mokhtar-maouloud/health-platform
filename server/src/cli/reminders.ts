import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app';
import { PrescriptionsService } from '../prescriptions';

/** شغّله مرة كل يوم من جدولة الخادم (cron). إعادة تشغيله لا ترسل التذكير مرتين. */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    console.log(`reminders sent: ${await app.get(PrescriptionsService).remind()}`);
  } finally {
    await app.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
