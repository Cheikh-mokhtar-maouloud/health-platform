/**
 * ما يكفي من NestJS لتشغيل كود الخادم نفسه داخل المتصفح، للتجربة فقط.
 * المسارات والصلاحيات والتحقق من المدخلات هي نفسها؛ الحد من عدد الطلبات غير موجود هنا.
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync, ValidationError } from 'class-validator';

export class HttpException extends Error {
  constructor(readonly response: any, readonly status: number) { super(typeof response === 'string' ? response : response?.message); }
  body() { return typeof this.response === 'string' ? { message: this.response, statusCode: this.status } : this.response; }
}
const kind = (status: number) => class extends HttpException { constructor(r: any) { super(r, status); } };
export const BadRequestException = kind(400), UnauthorizedException = kind(401), ForbiddenException = kind(403), NotFoundException = kind(404), ConflictException = kind(409), ServiceUnavailableException = kind(503);

export const SetMetadata = (key: string, value: unknown) => (target: any, _k?: any, d?: any) => { Reflect.defineMetadata(key, value, d ? d.value : target); };
export const applyDecorators = (...all: any[]) => (target: any, k?: any, d?: any) => { for (const x of all) x(target, k, d); };
const nothing = () => () => {};
export const Injectable = () => (_: any) => {};
export const Module = nothing;
export const Controller = (prefix = '') => SetMetadata('prefix', prefix);
export const HttpCode = (n: number) => SetMetadata('code', n);
const route = (method: string) => (path = '') => SetMetadata('route', { method, path });
export const Get = route('GET'), Post = route('POST'), Put = route('PUT'), Patch = route('PATCH'), Delete = route('DELETE');

interface Arg { index: number; kind: string; name?: string; pipe?: any; read?: (d: unknown, ctx: any) => unknown }
const arg = (a: Omit<Arg, 'index'>) => (target: any, key: string, index: number) => {
  const list: Arg[] = Reflect.getOwnMetadata('args', target, key) ?? [];
  list.push({ ...a, index });
  Reflect.defineMetadata('args', list, target, key);
};
export const Body = () => arg({ kind: 'body' });
export const Query = () => arg({ kind: 'query' });
export const Param = (name: string, pipe?: any) => arg({ kind: 'param', name, pipe });
export const Res = () => arg({ kind: 'res' });
export const Ip = () => arg({ kind: 'ip' });
export const createParamDecorator = (read: any) => () => arg({ kind: 'custom', read });
export class ParseUUIDPipe {}
export class Logger { warn(m: string) { console.warn(m); } }
// swagger و throttler
export const ApiTags = nothing, ApiBearerAuth = nothing, ApiHeader = nothing, ApiExcludeController = nothing, Throttle = nothing;
// core
export class Reflector { getAllAndOverride(key: string, targets: any[]) { for (const x of targets) { const v = Reflect.getMetadata(key, x); if (v !== undefined) return v; } } }

const texts = (errors: ValidationError[]): string[] => errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...texts(e.children ?? [])]);
function clean(type: any, value: any) {
  const x = plainToInstance(type, value ?? {}, {});
  const errors = validateSync(x as object, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) throw new BadRequestException({ message: texts(errors), statusCode: 400 });
  return x;
}

export function createServer(controllers: any[], guardType: any, given: Map<any, any> = new Map()) {
  const made = given;
  const make = (type: any): any => {
    if (!made.has(type)) made.set(type, new type(...(Reflect.getMetadata('design:paramtypes', type) ?? []).map(make)));
    return made.get(type);
  };
  const guard = make(guardType);
  const routes = controllers.flatMap((c) => {
    const self = make(c), prefix: string = Reflect.getMetadata('prefix', c) ?? '';
    return Object.getOwnPropertyNames(c.prototype).filter((k) => k !== 'constructor').flatMap((key) => {
      const fn = c.prototype[key], r = Reflect.getMetadata('route', fn);
      if (!r) return [];
      const parts = `${prefix}/${r.path}`.split('/').filter(Boolean);
      return [{ c, self, key, fn, method: r.method as string, parts }];
    });
  });
  let token: string | undefined;

  async function handle(method: string, url: string, body: unknown, membership?: string) {
    const [path, search] = url.split('?');
    const at = path.split('/').filter(Boolean).map(decodeURIComponent);
    const r = routes.find((x) => x.method === method && x.parts.length === at.length && x.parts.every((p, i) => p[0] === ':' || p === at[i]));
    if (!r) return { status: 404, body: { message: 'Not found' } };
    const params = Object.fromEntries(r.parts.flatMap((p, i) => (p[0] === ':' ? [[p.slice(1), at[i]]] : [])));
    const req: any = { headers: { ...(token && { authorization: `Bearer ${token}` }), ...(membership && { 'x-membership-id': membership }) }, ip: 'demo' };
    const ctx = { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => r.fn, getClass: () => r.c };
    try {
      await guard.canActivate(ctx);
      const types = Reflect.getMetadata('design:paramtypes', r.c.prototype, r.key) ?? [];
      const args: unknown[] = [];
      for (const a of (Reflect.getMetadata('args', r.c.prototype, r.key) ?? []) as Arg[]) {
        args[a.index] = a.kind === 'body' ? clean(types[a.index], body) : a.kind === 'query' ? clean(types[a.index], Object.fromEntries(new URLSearchParams(search)))
          : a.kind === 'param' ? (a.pipe === ParseUUIDPipe && !isUUID(params[a.name!]) ? (() => { throw new BadRequestException('Validation failed'); })() : params[a.name!])
          : a.kind === 'res' ? { cookie: (_: string, v: string) => { token = v; }, clearCookie: () => { token = undefined; } } : a.kind === 'ip' ? 'demo' : a.read!(undefined, ctx);
      }
      const out = await r.self[r.key](...args);
      return { status: Reflect.getMetadata('code', r.fn) ?? (method === 'POST' ? 201 : 200), body: out === undefined ? null : JSON.parse(JSON.stringify(out)) };
    } catch (e) {
      if (e instanceof HttpException) return { status: e.status, body: e.body() };
      console.error(e);
      return { status: 500, body: null };
    }
  }
  return { handle, get: make };
}
