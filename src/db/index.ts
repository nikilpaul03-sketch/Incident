import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, PoolClient } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

// Defaults for local Windows development (Cloud SQL Auth Proxy connects to localhost:5432)
const defaultSqlHost = process.env['SQL_HOST'] || '127.0.0.1';
const defaultSqlPort = Number(process.env['SQL_PORT']) || 5432;
const defaultSqlUser = process.env['SQL_USER'] || 'postgres';
const defaultSqlDatabase = process.env['SQL_DB_NAME'] || 'incident_intelligence';

// Pool configuration with bounded concurrency
// Production defaults based on managed Cloud SQL limits
const POOL_MAX = Number(process.env['SQL_POOL_MAX'] || 15);  // Reduced from 20 to stay within Cloud SQL limits
const POOL_IDLE_TIMEOUT_MS = 30_000;
const POOL_CONNECTION_TIMEOUT_MS = 15_000;
const POOL_QUERY_TIMEOUT_MS = 30_000;

let poolCreated = false;

export const createPool = () => {
  if (!global._postgresPool) {
    const host = process.env['SQL_HOST'] ? process.env['SQL_HOST'] : defaultSqlHost;
    const user = process.env['SQL_USER'] || defaultSqlUser;
    const password = process.env['SQL_PASSWORD'] || '';
    const database = process.env['SQL_DB_NAME'] || defaultSqlDatabase;

    global._postgresPool = new Pool({
      host,
      port: Number(process.env['SQL_PORT']) || defaultSqlPort,
      user,
      password,
      database,
      max: POOL_MAX,
      idleTimeoutMillis: POOL_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });

    poolCreated = true;
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

/**
 * Execute a query with automatic client release and query timeout.
 * Use for manual pool operations to prevent connection leaks.
 */
export async function withClient<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const p = createPool();
  const client = await p.connect();
  try {
    // Set query timeout on this client
    await client.query(`SET statement_timeout = ${POOL_QUERY_TIMEOUT_MS}`);
    return await fn(client);
  } finally {
    client.release();
  }
}

/**
 * Execute a transaction with automatic commit/rollback and client release.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const p = createPool();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET statement_timeout = ${POOL_QUERY_TIMEOUT_MS}`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Get pool statistics for monitoring.
 */
export function getPoolStats() {
  const p = global._postgresPool;
  if (!p) return { total: 0, idle: 0, waiting: 0 };
  return {
    total: p.totalCount,
    idle: p.idleCount,
    waiting: p.waitingCount,
  };
}

/**
 * Diagnose PostgreSQL connection without exposing credentials.
 * Returns sanitized error info for health endpoint.
 */
export function diagnoseDbConnection(): {
  host: string;
  port: number;
  user: string;
  database: string;
  hasHostEnv: boolean;
  poolStats: ReturnType<typeof getPoolStats>;
} {
  const host = process.env['SQL_HOST'] || '127.0.0.1 (default)';
  const port = Number(process.env['SQL_PORT'] || 5432);
  const user = process.env['SQL_USER'] || 'postgres (default)';
  const database = process.env['SQL_DB_NAME'] || 'incident_intelligence (default)';
  const hasHostEnv = !!process.env['SQL_HOST'];

  return {
    host,
    port,
    user,
    database,
    hasHostEnv,
    poolStats: getPoolStats(),
  };
}

/**
 * Get the underlying pool for advanced operations.
 */
export function getPool(): Pool | undefined {
  return global._postgresPool;
}
