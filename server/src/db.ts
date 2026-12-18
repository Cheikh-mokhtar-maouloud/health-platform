import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';
import { config } from './config';

// التاريخ بلا وقت يبقى نصًا، حتى لا تغيّره المنطقة الزمنية
types.setTypeParser(types.builtins.DATE, (v) => v);

export type Queryable = Pick<PoolClient, 'query'>;

@Injectable()
export class Db implements OnApplicationShutdown {
  readonly pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

  async all<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, params)).rows;
  }

  async one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(sql, params))[0];
  }

  async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export const isDuplicate = (e: unknown) => (e as { code?: string })?.code === '23505';
