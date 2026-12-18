function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

function load() {
  const production = process.env.NODE_ENV === 'production';
  const appSecret = required('APP_SECRET');
  if (appSecret.length < 32) throw new Error('APP_SECRET must be at least 32 characters');
  const dataKey = Buffer.from(required('DATA_KEY'), 'base64');
  if (dataKey.length !== 32) throw new Error('DATA_KEY must be 32 bytes encoded as base64');
  if (production && !process.env.PUBLIC_URL?.startsWith('https://')) throw new Error('PUBLIC_URL must be an https address in production');
  if (production && process.env.DEMO === '1') throw new Error('DEMO is not allowed in production');
  return {
    production,
    appSecret,
    dataKey,
    databaseUrl: required('DATABASE_URL'),
    port: Number(process.env.PORT ?? 3000),
    webOrigin: process.env.WEB_ORIGIN || false,
    // عنوان صفحة التحقق المطبوع في رمز QR
    publicUrl: (process.env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    // عدد الخوادم الوسيطة أمام التطبيق، ليُعرف عنوان المستخدم الحقيقي
    trustProxy: Number(process.env.TRUST_PROXY ?? 0),
    demo: process.env.DEMO === '1',
    twilio: { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN, from: process.env.TWILIO_FROM },
    smsProvider: process.env.SMS_PROVIDER ?? 'console',
  };
}

export const config = load();
