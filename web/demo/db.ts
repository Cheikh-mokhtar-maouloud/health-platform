// PostgreSQL نفسه (PGlite) داخل المتصفح، بواجهة server/src/db.ts
import { PGlite, types } from '@electric-sql/pglite';
import { Buffer } from 'buffer';

let pg: PGlite;
const parsers = { [types.DATE]: (v: string) => v, [types.BYTEA]: (v: string) => Buffer.from(v.slice(2), 'hex') };
const run = (q: Pick<PGlite, 'query'>) => ({
  query: async (sql: string, params: unknown[] = []) => {
    const r = await q.query<any>(sql, params.map((p) => (p === undefined ? null : p)), { parsers });
    return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 };
  },
});

export async function openDb(files: { wasm: ArrayBuffer; data: ArrayBuffer }, migrations: string[]) {
  pg = await PGlite.create({ wasmModule: await WebAssembly.compile(files.wasm), fsBundle: new Blob([files.data]) });
  for (const sql of migrations) await pg.exec(sql);
}
export class Db {
  pool = { query: (sql: string, p?: unknown[]) => run(pg).query(sql, p) };
  async all(sql: string, p: unknown[] = []) { return (await this.pool.query(sql, p)).rows; }
  async one(sql: string, p: unknown[] = []) { return (await this.all(sql, p))[0]; }
  tx<T>(work: (c: any) => Promise<T>) { return pg.transaction((x) => work(run(x as any))) as Promise<T>; }
}
export const isDuplicate = (e: any) => e?.code === '23505';
