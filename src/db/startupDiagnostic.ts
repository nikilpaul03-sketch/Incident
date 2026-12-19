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

export async function runStartupDatabaseDiagnostic(): Promise<void> {
  const expected = getExpectedPublicTableNames();
  let connectionPassed = false;
  let databaseName: string | null = null;
  let schemaName: string | null = null;
  let existingTableCount: number | null = null;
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

    console.info('[startup-db-diagnostic]', JSON.stringify({
      connection: connectionPassed ? 'PASS' : 'FAIL',
      databaseName,
      schemaName,
      expectedTableCount: expected.length,
      existingTableCount,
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
      missingTableNames,
      sqlStateCodes: extractPostgresSqlStateCodes(error),
      errorType: getSafeErrorType(error),
    }));
  }
}
