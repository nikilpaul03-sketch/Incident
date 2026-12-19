import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getTableName, isTable } from 'drizzle-orm';
import * as schema from './schema.ts';
import { getPool } from './index.ts';

const expectedTableNames = Object.values(schema)
  .reduce<string[]>((names, value) => {
    if (isTable(value)) names.push(getTableName(value));
    return names;
  }, [])
  .sort();

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
const NESTED_ERROR_KEYS = ['cause', 'originalError', 'driverError'] as const;
const SAFE_ERROR_TYPES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
]);

export function getExpectedPublicTableNames(): string[] {
  return [...expectedTableNames];
}

export function getMissingTableNames(expected: string[], existing: string[]): string[] {
  const existingNames = new Set(existing);
  return expected.filter((tableName) => !existingNames.has(tableName));
}

export function extractPostgresSqlStateCodes(error: unknown): string[] {
  const pending: unknown[] = [error];
  const visited = new Set<object>();
  const sqlStates = new Set<string>();

  while (pending.length > 0 && visited.size < 64) {
    const current = pending.shift();
    if (typeof current !== 'object' || current === null || visited.has(current)) continue;
    visited.add(current);

    const errorWithCause = current as Record<string, unknown>;
    if (
      typeof errorWithCause.code === 'string' &&
      SQLSTATE_PATTERN.test(errorWithCause.code)
    ) {
      sqlStates.add(errorWithCause.code);
    }

    for (const key of NESTED_ERROR_KEYS) {
      if (errorWithCause[key] !== undefined) pending.push(errorWithCause[key]);
    }
  }

  return [...sqlStates];
}

export function getSafeErrorType(error: unknown): string {
  const name = error instanceof Error ? error.name : 'NonError';
  return SAFE_ERROR_TYPES.has(name) ? name : 'Error';
}

export function getPendingMigrationCount(
  hasMarker: boolean,
  latestMarkerTimestamp: string | null,
  journalEntries: { when: number }[],
): number {
  const lastTimestamp = hasMarker ? Number(latestMarkerTimestamp) : undefined;
  return journalEntries.filter(
    (entry) => lastTimestamp === undefined || lastTimestamp < entry.when,
  ).length;
}

type MigrationJournalEntry = { tag: string; when: number; hash: string };
type MigrationMarker = { hash: string; created_at: string | null };

export function compareMigrationMarkers(
  journalEntries: MigrationJournalEntry[],
  markers: MigrationMarker[],
): {
  comparisons: {
    tag: string;
    journalTimestamp: number;
    recorded: boolean;
    hashMatches: boolean;
    pending: boolean;
  }[];
  pendingMigrationCount: number;
  unmatchedMarkerCount: number;
} {
  const latestMarker = markers[0];
  const comparisons = journalEntries.map((entry) => {
    const recorded = markers.some(
      (marker) => Number(marker.created_at) === entry.when,
    );
    const hashMatches = markers.some(
      (marker) =>
        Number(marker.created_at) === entry.when && marker.hash === entry.hash,
    );
    const pending =
      !latestMarker || Number(latestMarker.created_at) < entry.when;

    return {
      tag: entry.tag,
      journalTimestamp: entry.when,
      recorded,
      hashMatches,
      pending,
    };
  });

  return {
    comparisons,
    pendingMigrationCount: comparisons.filter((entry) => entry.pending).length,
    unmatchedMarkerCount: markers.filter(
      (marker) =>
        !journalEntries.some(
          (entry) =>
            Number(marker.created_at) === entry.when &&
            marker.hash === entry.hash,
        ),
    ).length,
  };
}

export async function runMigrationTrackingPreflight(): Promise<void> {
  let connectionPassed = false;
  let databaseName: string | null = null;
  let trackingSchemaExists: boolean | null = null;
  let trackingTableExists: boolean | null = null;
  let markerCount: number | null = null;
  let latestMarkerTimestamp: string | null = null;
  let journalEntryCount: number | null = null;
  let latestJournalTimestamp: number | null = null;
  let pendingMigrationCount: number | null = null;
  let unmatchedMarkerCount: number | null = null;
  let migrationComparisons: ReturnType<typeof compareMigrationMarkers>['comparisons'] = [];
  let existingTableCount: number | null = null;
  let missingTableCount: number | null = null;
  let missingTableNames: string[] = [];

  try {
    const journalPath = path.resolve(process.cwd(), 'drizzle', 'meta', '_journal.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: { tag: string; when: number }[];
    };
    const journalEntries: MigrationJournalEntry[] = journal.entries.map((entry) => ({
      ...entry,
      hash: createHash('sha256')
        .update(
          fs.readFileSync(
            path.resolve(process.cwd(), 'drizzle', `${entry.tag}.sql`),
          ),
        )
        .digest('hex'),
    }));
    journalEntryCount = journal.entries.length;
    latestJournalTimestamp =
      journal.entries[journal.entries.length - 1]?.when ?? null;

    const pool = getPool();
    if (!pool) throw new Error('Database pool unavailable');

    const identity = await pool.query<{ database_name: string }>(
      'SELECT current_database() AS database_name',
    );
    connectionPassed = true;
    databaseName = identity.rows[0]?.database_name ?? null;

    const trackingObjects = await pool.query<{
      tracking_schema_exists: boolean;
      tracking_table_exists: boolean;
    }>(
      `SELECT to_regnamespace('drizzle') IS NOT NULL AS tracking_schema_exists,
         to_regclass('drizzle.__drizzle_migrations') IS NOT NULL
         AS tracking_table_exists`,
    );
    trackingSchemaExists =
      trackingObjects.rows[0]?.tracking_schema_exists ?? false;
    trackingTableExists =
      trackingObjects.rows[0]?.tracking_table_exists ?? false;

    if (trackingTableExists) {
      const markerResult = await pool.query<MigrationMarker>(
        `SELECT hash, created_at::text AS created_at
         FROM drizzle.__drizzle_migrations
         ORDER BY created_at DESC`,
      );
      const markers = markerResult.rows;
      markerCount = markers.length;
      latestMarkerTimestamp = markers[0]?.created_at ?? null;
      const comparison = compareMigrationMarkers(journalEntries, markers);
      migrationComparisons = comparison.comparisons;
      pendingMigrationCount = comparison.pendingMigrationCount;
      unmatchedMarkerCount = comparison.unmatchedMarkerCount;
    } else {
      markerCount = 0;
      const comparison = compareMigrationMarkers(journalEntries, []);
      migrationComparisons = comparison.comparisons;
      pendingMigrationCount = comparison.pendingMigrationCount;
      unmatchedMarkerCount = comparison.unmatchedMarkerCount;
    }

    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const existing = tables.rows.map((row) => row.table_name);
    existingTableCount = existing.length;
    missingTableNames = getMissingTableNames(expectedTableNames, existing);
    missingTableCount = missingTableNames.length;

    console.info('[migration-tracking-preflight]', JSON.stringify({
      connection: connectionPassed ? 'PASS' : 'FAIL',
      databaseName,
      trackingSchemaExists,
      trackingTableExists,
      markerCount,
      latestMarkerTimestamp,
      journalEntryCount,
      latestJournalTimestamp,
      pendingMigrationCount,
      unmatchedMarkerCount,
      migrationComparisons,
      expectedTableCount: expectedTableNames.length,
      existingTableCount,
      missingTableCount,
      missingTableNames,
      migrationsExecuted: false,
    }));
  } catch (error) {
    console.error('[migration-tracking-preflight]', JSON.stringify({
      connection: connectionPassed ? 'PASS' : 'FAIL',
      databaseName,
      trackingSchemaExists,
      trackingTableExists,
      markerCount,
      latestMarkerTimestamp,
      journalEntryCount,
      latestJournalTimestamp,
      pendingMigrationCount,
      unmatchedMarkerCount,
      migrationComparisons,
      expectedTableCount: expectedTableNames.length,
      existingTableCount,
      missingTableCount,
      missingTableNames,
      migrationsExecuted: false,
      sqlStateCodes: extractPostgresSqlStateCodes(error),
      errorType: getSafeErrorType(error),
    }));
  }
}

export async function runStartupDatabaseDiagnostic(): Promise<void> {
  const expected = getExpectedPublicTableNames();
  let connectionPassed = false;
  let databaseName: string | null = null;
  let schemaName: string | null = null;
  let existingTableCount: number | null = null;
  let missingTableCount: number | null = null;
  let missingTableNames: string[] = [];

  try {
    const pool = getPool();
    if (!pool) throw new Error('Database pool unavailable');

    await pool.query('SELECT 1');
    connectionPassed = true;
    const identity = await pool.query<{
      database_name: string;
      schema_name: string | null;
    }>(
      'SELECT current_database() AS database_name, current_schema() AS schema_name',
    );
    databaseName = identity.rows[0]?.database_name ?? null;
    schemaName = identity.rows[0]?.schema_name ?? null;
    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const existing = tables.rows.map((row) => row.table_name);
    existingTableCount = existing.length;
    missingTableNames = getMissingTableNames(expected, existing);
    missingTableCount = missingTableNames.length;

    console.info('[startup-db-diagnostic]', JSON.stringify({
      connection: connectionPassed ? 'PASS' : 'FAIL',
      databaseName,
      schemaName,
      expectedTableCount: expected.length,
      existingTableCount,
      missingTableCount,
      missingTableNames,
      sqlStateCodes: [],
      errorType: null,
    }));
  } catch (error) {
    console.error('[startup-db-diagnostic]', JSON.stringify({
      connection: connectionPassed ? 'PASS' : 'FAIL',
      databaseName,
      schemaName,
      expectedTableCount: expected.length,
      existingTableCount,
      missingTableCount,
      missingTableNames,
      sqlStateCodes: extractPostgresSqlStateCodes(error),
      errorType: getSafeErrorType(error),
    }));
  }
}
