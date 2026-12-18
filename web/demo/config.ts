import { Buffer } from 'buffer';

// مفاتيح عشوائية تختفي مع إغلاق الصفحة
const random = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const config = {
  production: false, demo: true, appSecret: random(32).toString('hex'), dataKey: random(32), databaseUrl: '', port: 0, webOrigin: false,
  publicUrl: 'https://example.com', trustProxy: 0, smsProvider: 'console', twilio: {} as Record<string, string | undefined>,
};
