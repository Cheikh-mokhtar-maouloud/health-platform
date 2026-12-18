import 'reflect-metadata';
import assert from 'node:assert/strict';
import type { INestApplication } from '@nestjs/common';

// قاعدة منفصلة للاختبار، تُمسح في كل مرة
const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/.test(new URL(url).pathname)) {
  throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
}
Object.assign(process.env, {
  DATABASE_URL: url, NODE_ENV: 'test', SMS_PROVIDER: 'console',
  APP_SECRET: 'test-secret-'.repeat(4), DATA_KEY: Buffer.alloc(32, 7).toString('base64'),
});

/* eslint-disable @typescript-eslint/no-require-imports */
const { createApp } = require('../src/app') as typeof import('../src/app');
const { Db } = require('../src/db') as typeof import('../src/db');
const { SmsSender } = require('../src/sms') as typeof import('../src/sms');
const { migrate } = require('../src/cli/migrate') as typeof import('../src/cli/migrate');
const { createAdmin } = require('../src/cli/create-admin') as typeof import('../src/cli/create-admin');
export const { base32, totpCode, totpStep } = require('../src/crypto') as typeof import('../src/crypto');

export let app: INestApplication;
export let db: InstanceType<typeof Db>;
export let base: string;
export const sms = new Map<string, string>();
export const sent: { phone: string; text: string }[] = [];

export async function call(method: string, path: string, opts: { token?: string; as?: string; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(opts.token && { authorization: `Bearer ${opts.token}` }),
      ...(opts.as && { 'x-membership-id': opts.as }),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export async function login(phone: string): Promise<string> {
  await db.all(`UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE phone = $1`, [phone]);
  const r = await call('POST', '/auth/otp/request', { body: { phone } });
  assert.equal(r.status, 202);
  const v = await call('POST', '/auth/otp/verify', { body: { challengeId: r.body.challengeId, code: sms.get(phone) } });
  assert.equal(v.status, 200);
  return v.body.token;
}

export const secrets = new Map<string, Buffer>();
function fromBase32(s: string) {
  const bits = [...s].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
export async function strong(phone: string) {
  const token = await login(phone);
  const e = await call('POST', '/auth/totp/enroll', { token });
  assert.equal(e.status, 201);
  secrets.set(phone, fromBase32(e.body.secret));
  const v = await call('POST', '/auth/totp/verify', { token, body: { code: totpCode(secrets.get(phone)!, totpStep()) } });
  assert.equal(v.status, 204);
  const me = await call('GET', '/me', { token });
  return { token, as: me.body.memberships[0].id as string };
}

export const ADMIN = '+22220000001';

export async function start() {
  const raw = new Db();
  await raw.all('DROP SCHEMA public CASCADE');
  await raw.all('CREATE SCHEMA public');
  await raw.pool.end();
  await migrate(url!);
  await migrate(url!); // التشغيل الثاني لا يغيّر شيئًا
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  db = app.get(Db);
  app.get(SmsSender).send = async (phone, text) => {
    sent.push({ phone, text });
    const code = /\d{6}|\d{4}/.exec(text)?.[0];
    if (code) sms.set(phone, code);
  };
  await createAdmin(db, ADMIN, 'الإدارة');
}
export const stop = () => app.close();
