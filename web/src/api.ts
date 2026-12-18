import { serverText, t } from './i18n';

export interface Reply { status: number; body: any }
export type Transport = (method: string, path: string, body: unknown, membership?: string) => Promise<Reply>;

const overNetwork: Transport = async (method, path, body, membership) => {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(membership && { 'x-membership-id': membership }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* ليس JSON */ }
  return { status: res.status, body: data };
};

let transport = overNetwork;
export const setTransport = (x: Transport) => { transport = x; };

export class ApiError extends Error {
  constructor(readonly status: number, readonly data: any) { super(serverText(data?.message)); }
}

let membership: string | undefined;
export const actAs = (id?: string) => { membership = id; };

export async function api<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let r: Reply;
  try {
    r = await transport(method, path, body, membership);
  } catch {
    throw new Error(t('لا يوجد اتصال بالإنترنت. لم يُحفظ شيء.', 'Pas de connexion. Rien n’a été enregistré.'));
  }
  if (r.status >= 400) {
    if (r.status === 401 && path !== '/me' && !/otp|totp|unlock|export/.test(path)) dispatchEvent(new Event('signed-out'));
    throw new ApiError(r.status, r.body);
  }
  return r.body;
}
export const get = <T = any>(path: string) => api<T>('GET', path);
export const post = <T = any>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});

export function openPdf(f: { name: string; base64: string }) {
  const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
  (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));
