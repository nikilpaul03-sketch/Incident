import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPostgresSqlStateCodes,
  getSafeErrorType,
  getExpectedPublicTableNames,
  getMissingTableNames,
  compareMigrationMarkers,
  getPendingMigrationCount,
} from '../src/db/startupDiagnostic.ts';

test('startup database diagnostic derives physical names from Drizzle table exports', () => {
  const expected = getExpectedPublicTableNames();

  assert.equal(expected.length, 21);
  assert.ok(expected.includes('incident_events'));
  assert.ok(!expected.includes('incidentEvents'));
  assert.deepEqual(
    getMissingTableNames(expected, ['organizations', 'users']),
    expected.filter((tableName) => !['organizations', 'users'].includes(tableName)),
  );
});

test('startup database diagnostic extracts nested SQLSTATEs without exposing non-SQLSTATE codes', () => {
  const error = Object.assign(new Error('database connection failed'), {
    code: 'ECONNREFUSED',
    cause: {
      code: '08006',
      originalError: { code: '42P01' },
      driverError: { code: '28P01' },
    },
  });

  assert.deepEqual(extractPostgresSqlStateCodes(error), ['08006', '42P01', '28P01']);
});

test('startup database diagnostic handles cyclic error causes', () => {
  const error: { code: string; cause?: unknown } = { code: '08006' };
  error.cause = error;

  assert.deepEqual(extractPostgresSqlStateCodes(error), ['08006']);
});

test('startup database diagnostic only logs allowlisted error type names', () => {
  const error = new Error('redacted');
  error.name = 'CustomerName';

  assert.equal(getSafeErrorType(error), 'Error');
  assert.equal(getSafeErrorType(new TypeError('redacted')), 'TypeError');
});

test('migration preflight predicts Drizzle marker-based migration skips', () => {
  const journal = [{ when: 100 }, { when: 200 }];

  assert.equal(getPendingMigrationCount(false, null, journal), 2);
  assert.equal(getPendingMigrationCount(true, '150', journal), 1);
  assert.equal(getPendingMigrationCount(true, '200', journal), 0);
  assert.equal(getPendingMigrationCount(true, '250', journal), 0);
});

test('migration preflight compares journal timestamps and hashes without treating mismatches as applied', () => {
  const journal = [
    { tag: '0000_initial', when: 100, hash: 'expected-hash' },
  ];

  assert.deepEqual(
    compareMigrationMarkers(journal, [
      { hash: 'different-hash', created_at: '100' },
    ]),
    {
      comparisons: [{
        tag: '0000_initial',
        journalTimestamp: 100,
        recorded: true,
        hashMatches: false,
        pending: false,
      }],
      pendingMigrationCount: 0,
      unmatchedMarkerCount: 1,
    },
  );
});
