// بديل node:crypto للمتصفح، بالدوال التي يستعملها الخادم فقط
import { gcm } from '@noble/ciphers/aes';
import { hmac } from '@noble/hashes/hmac';
import { sha1 } from '@noble/hashes/sha1';
import { sha256 } from '@noble/hashes/sha256';
import { Buffer } from 'buffer';

const bytes = (x: string | Uint8Array) => (typeof x === 'string' ? new TextEncoder().encode(x) : x);
const algo = { sha1, sha256 };
export const createHash = (a: keyof typeof algo) => { const h = algo[a].create(); const me = { update: (x: any) => { h.update(bytes(x)); return me; }, digest: () => Buffer.from(h.digest()) }; return me; };
export const createHmac = (a: keyof typeof algo, key: any) => { const h = hmac.create(algo[a], bytes(key)); const me = { update: (x: any) => { h.update(bytes(x)); return me; }, digest: () => Buffer.from(h.digest()) }; return me; };
export const randomBytes = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const randomInt = (min: number, max: number) => min + Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (max - min));
export const randomUUID = () => crypto.randomUUID();
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => a.every((x, i) => x === b[i]);
export const createCipheriv = (_: string, key: Uint8Array, iv: Uint8Array) => {
  let out = new Uint8Array();
  return { update: (x: Uint8Array) => { out = gcm(new Uint8Array(key), new Uint8Array(iv)).encrypt(new Uint8Array(x)); return Buffer.from(out.slice(0, -16)); }, final: () => Buffer.alloc(0), getAuthTag: () => Buffer.from(out.slice(-16)) };
};
export const createDecipheriv = (_: string, key: Uint8Array, iv: Uint8Array) => {
  let tag = new Uint8Array();
  return { setAuthTag: (t: Uint8Array) => { tag = new Uint8Array(t); }, update: (x: Uint8Array) => Buffer.from(gcm(new Uint8Array(key), new Uint8Array(iv)).decrypt(new Uint8Array([...x, ...tag]))), final: () => Buffer.alloc(0) };
};

// حزمة buffer لا تعرف base64url
const plain = Buffer.prototype.toString;
Buffer.prototype.toString = function (this: Buffer, enc?: any, a?: number, b?: number) {
  return enc === 'base64url' ? plain.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : plain.call(this, enc, a, b);
};
