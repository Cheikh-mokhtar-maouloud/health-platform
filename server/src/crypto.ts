import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual,
} from 'node:crypto';
import { config } from './config';

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest();

export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
// الرمز قصير، لذلك يُخلط بسر الخادم: تسريب القاعدة وحدها لا يكشفه
export const hashOtp = (id: string, code: string) =>
  createHmac('sha256', config.appSecret).update(`${id}:${code}`).digest();
export const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export function encrypt(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', config.dataKey, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

export function decrypt(sealed: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', config.dataKey, sealed.subarray(0, 12));
  d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
}

// TOTP حسب RFC 6238، متوافق مع Google Authenticator وأمثاله
const STEP_SECONDS = 30;
export const totpStep = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

export function totpCode(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** يعيد رقم الفترة المطابقة، أو null. يُرفض الرمز المستعمل سابقًا. */
export function matchTotp(secret: Buffer, code: string, lastStep: number): number | null {
  const now = totpStep();
  for (const step of [now, now - 1, now + 1]) {
    if (step > lastStep && sameBytes(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

export function base32(bytes: Buffer): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((b) => alphabet[parseInt(b.padEnd(5, '0'), 2)]).join('');
}
