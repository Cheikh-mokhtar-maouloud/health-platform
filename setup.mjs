// ينشئ ملف .env بأسرار عشوائية، مرة واحدة فقط
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const env = [
  `DB_PASSWORD=${randomBytes(24).toString('hex')}`,
  `APP_SECRET=${randomBytes(32).toString('hex')}`,
  `DATA_KEY=${randomBytes(32).toString('base64')}`,
  `BACKUP_PASSWORD=${randomBytes(32).toString('hex')}`,
  '',
  '# للخادم الحقيقي فقط',
  'DOMAIN=',
  'SMS_PROVIDER=twilio',
  'TWILIO_ACCOUNT_SID=',
  'TWILIO_AUTH_TOKEN=',
  'TWILIO_FROM=',
].join('\n') + '\n';

try {
  writeFileSync(new URL('.env', import.meta.url), env, { flag: 'wx', mode: 0o600 });
  console.log('.env created. Keep it secret and back it up.');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.log('.env already exists, nothing changed.');
}
