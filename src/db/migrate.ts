import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { PoolClient } from 'pg';
import * as schema from './schema.ts';
import { getPool } from './index.ts';

const MIGRATION_LOCK_NAMESPACE = 1_229_805_897;
const MIGRATION_LOCK_KEY = 1;

export async function runDatabaseMigrations(): Promise<void> {
  const pool = getPool();
  if (!pool) throw new Error('Database pool unavailable for migrations');

  const client = await pool.connect();
  let lockAcquired = false;
  let clientReleased = false;

  try {
    await acquireMigrationLock(client);
    lockAcquired = true;

    await migrate(drizzle(client, { schema }), {
      migrationsFolder: path.resolve(process.cwd(), 'drizzle'),
    });
  } finally {
    if (lockAcquired) {
      try {
        await releaseMigrationLock(client);
      } catch (error) {
        client.release(error instanceof Error ? error : true);
        clientReleased = true;
        throw error;
      }
    }

    if (!clientReleased) client.release();
  }
}

async function acquireMigrationLock(client: PoolClient): Promise<void> {
  await client.query(
    'SELECT pg_advisory_lock($1::integer, $2::integer)',
    [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_KEY],
  );
}

async function releaseMigrationLock(client: PoolClient): Promise<void> {
  const result = await client.query<{ unlocked: boolean }>(
    'SELECT pg_advisory_unlock($1::integer, $2::integer) AS unlocked',
    [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_KEY],
  );

  if (!result.rows[0]?.unlocked) {
    throw new Error('Database migration lock was not held during release');
  }
}
