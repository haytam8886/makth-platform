import { Pool, type PoolClient, type QueryResultRow } from 'pg';

let pool: Pool | undefined;

/** Never fall back from a preview database to production. No schema writes here. */
export function databaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL_ENV === 'production' && !env.DATABASE_URL_APP) throw new Error('Production requires the restricted Makth application role');
  const url = env.VERCEL_ENV === 'preview' ? env.PREVIEW_DATABASE_URL : env.DATABASE_URL_APP || env.DATABASE_URL;
  if (!url) throw new Error('Makth database is not configured for this environment');
  return url;
}

export function getPool(): Pool {
  if (!pool) {
    const connectionString = databaseUrl();
    pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000,
      ...(/\.neon\.tech(?=[:/]|$)/.test(new URL(connectionString).hostname) ? { ssl: true } : {}) });
    pool.on('error', () => console.error('[makth-db] idle database connection failed'));
  }
  return pool;
}

export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query(sql, params)).rows as T[];
}

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const value = await fn(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

/** Operational tables always run as the original restricted RLS role. */
export async function scopeTenant(client: PoolClient, companyId: string): Promise<void> {
  await client.query('SET LOCAL ROLE sora_app');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [companyId]);
}

export type { PoolClient, QueryResultRow };
