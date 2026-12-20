import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getTableColumns, getTableName, isTable } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, getPool } from '../src/db/index.ts';
import { runDatabaseMigrations } from '../src/db/migrate.ts';
import * as schema from '../src/db/schema.ts';
import { getExpectedPublicTableNames } from '../src/db/startupDiagnostic.ts';
import { ensureWorkspaceSeeded } from '../src/services/bootstrap.ts';
import { organizations, users } from '../src/db/schema.ts';

const runPostgresMigrationTests =
  process.env['RUN_POSTGRES_MIGRATION_TESTS'] === 'true';

if (runPostgresMigrationTests && process.env.NODE_ENV !== 'test') {
  throw new Error('PostgreSQL migration tests require NODE_ENV=test.');
}

test(
  'PostgreSQL 18 migration startup is transactional, concurrent-safe, and workspace seeding is retry-safe',
  { skip: !runPostgresMigrationTests },
  async () => {
    const pool = getPool();
    if (!pool) throw new Error('Database pool unavailable for migration tests');

    const migrationDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'incident-migration-rollback-'),
    );

    try {
      const postgresVersion = await pool.query<{ server_version_num: string }>(
        'SHOW server_version_num',
      );
      assert.match(postgresVersion.rows[0]?.server_version_num ?? '', /^18\d{4}$/);

      await mkdir(path.join(migrationDirectory, 'meta'));
      await writeFile(
        path.join(migrationDirectory, 'meta', '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'postgresql',
          entries: [
            {
              idx: 0,
              version: '7',
              when: Date.now() + 60_000,
              tag: '0000_rollback_probe',
              breakpoints: true,
            },
          ],
        }),
      );
      await writeFile(
        path.join(migrationDirectory, '0000_rollback_probe.sql'),
        [
          'CREATE TABLE "migration_rollback_probe" ("id" integer);',
          '--> statement-breakpoint',
          'SELECT 1 / 0;',
        ].join('\n'),
      );

      const client = await pool.connect();
      try {
        await assert.rejects(() =>
          migrate(drizzle(client), { migrationsFolder: migrationDirectory }),
        );
      } finally {
        client.release();
      }

      const rollbackProbe = await pool.query<{ table_name: string | null }>(
        `SELECT to_regclass('public.migration_rollback_probe')::text AS table_name`,
      );
      assert.equal(rollbackProbe.rows[0]?.table_name, null);

      const failedMigrationMarkers = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations`,
      );
      assert.equal(failedMigrationMarkers.rows[0]?.count, '0');

      await Promise.all([runDatabaseMigrations(), runDatabaseMigrations()]);

      const tables = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
         ORDER BY table_name`,
      );
      assert.deepEqual(
        tables.rows.map((row) => row.table_name).sort(),
        getExpectedPublicTableNames(),
      );

      const expectedColumns = Object.values(schema)
        .flatMap((table) => {
          if (!isTable(table)) return [];
          const tableName = getTableName(table);
          return Object.values(getTableColumns(table)).map(
            (column) => `${tableName}.${column.name}`,
          );
        })
        .sort();
      const actualColumns = await pool.query<{
        table_name: string;
        column_name: string;
      }>(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = 'public'
         ORDER BY table_name, column_name`,
      );
      assert.deepEqual(
        actualColumns.rows
          .map((column) => `${column.table_name}.${column.column_name}`)
          .sort(),
        expectedColumns,
      );

      const foreignKeys = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM pg_constraint
         WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
      );
      assert.equal(foreignKeys.rows[0]?.count, 50);

      const indexes = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_indexes WHERE schemaname = 'public'`,
      );
      assert.equal(indexes.rows[0]?.count, 50);

      const migrationSql = await readFile(
        path.resolve(
          process.cwd(),
          'drizzle',
          '0000_flat_serpent_society.sql',
        ),
        'utf8',
      );
      assert.doesNotMatch(
        migrationSql,
        /\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM)\b/i,
      );
      assert.doesNotMatch(
        migrationSql,
        /\bALTER\s+TABLE\b[^;]*\b(DROP|TYPE|SET\s+NOT\s+NULL)\b/i,
      );

      const markerCount = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations`,
      );
      assert.equal(markerCount.rows[0]?.count, '1');

      const suffix = Date.now();
      const [organization] = await db
        .insert(organizations)
        .values({
          name: 'Migration Test Workspace',
          slug: `migration-test-${suffix}`,
          hindsightBankId: `bank-migration-test-${suffix}`,
        })
        .returning();
      const [user] = await db
        .insert(users)
        .values({
          uid: `migration-test-user-${suffix}`,
          email: 'migration-test@example.invalid',
          displayName: 'Migration Test User',
          avatarInitials: 'MT',
        })
        .returning();

      await Promise.all([
        ensureWorkspaceSeeded(
          organization.id,
          user.id,
          user.email,
          organization.hindsightBankId,
        ),
        ensureWorkspaceSeeded(
          organization.id,
          user.id,
          user.email,
          organization.hindsightBankId,
        ),
      ]);
      await ensureWorkspaceSeeded(
        organization.id,
        user.id,
        user.email,
        organization.hindsightBankId,
      );

      const seedCounts = await pool.query<{
        services: number;
        integrations: number;
        runbooks: number;
        incidents: number;
        initialization_markers: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM services WHERE organization_id = $1) AS services,
           (SELECT count(*)::int FROM integrations WHERE organization_id = $1) AS integrations,
           (SELECT count(*)::int FROM runbooks WHERE organization_id = $1) AS runbooks,
           (SELECT count(*)::int FROM incidents WHERE organization_id = $1) AS incidents,
           (SELECT count(*)::int FROM audit_logs
            WHERE organization_id = $1 AND action = 'workspace.initialized')
           AS initialization_markers`,
        [organization.id],
      );
      assert.deepEqual(seedCounts.rows[0], {
        services: 5,
        integrations: 2,
        runbooks: 3,
        incidents: 3,
        initialization_markers: 1,
      });

      await runDatabaseMigrations();
      const finalMarkerCount = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations`,
      );
      assert.equal(finalMarkerCount.rows[0]?.count, '1');
    } finally {
      await rm(migrationDirectory, { recursive: true, force: true });
      await pool.end();
    }
  },
);
