import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractPostgresSqlState,
  sanitizeDiagnosticMessage,
} from './error-extraction.ts';

describe('PostgreSQL SQLState extraction', () => {
  it('extracts SQLSTATE from direct Error', () => {
    const error = new Error('duplicate key value violates unique constraint');
    (error as any).code = '23505';
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, '23505');
  });

  it('extracts SQLSTATE from nested Error cause', () => {
    const error = new Error('connection timeout');
    (error as any).cause = new Error('connection timeout');
    (error.cause as any).code = '57P02';
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, '57P02');
  });

  it('extracts SQLSTATE from non-Error cause object with code property', () => {
    const error = new Error('driver error');
    (error as any).cause = { code: '08006' };
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, '08006');
  });

  it('extracts SQLSTATE from nested driverError and originalError properties', () => {
    const error = new Error('query failed');
    (error as any).cause = { driverError: { originalError: { code: '42P01' } } };
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, '42P01');
  });

  it('traverses nested non-Error cause objects', () => {
    const error = new Error('driver error');
    (error as any).cause = { code: '08006', driverError: { code: '28P01' } };
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, '08006');
  });

  it('handles errors without SQLSTATE', () => {
    const error = new Error('connection timeout');
    (error as any).code = undefined;
    const { sqlstate } = extractPostgresSqlState(error);
    assert.equal(sqlstate, null);
  });

  it('protects against circular causes', () => {
    const inner = new Error('inner');
    const outer = new Error('outer');
    outer.cause = inner;
    inner.cause = outer;
    const { sqlstate, causeChain } = extractPostgresSqlState(outer);
    assert.equal(sqlstate, null);
    assert.ok(causeChain.length <= 10);
  });

  it('handles non-Error objects', () => {
    const { sqlstate, name } = extractPostgresSqlState('just a string');
    assert.equal(sqlstate, null);
    assert.equal(name, 'UnknownError');
  });

  it('does not expose caller-controlled error names in diagnostics', () => {
    const error = new Error('database error');
    error.name = 'account@example.com';
    const { name } = extractPostgresSqlState(error);
    assert.equal(name, 'Error');
  });

  it('extracts from deeply nested cause chain', () => {
    const base = new Error('base');
    const level1 = new Error('level1');
    base.cause = level1;
    const level2 = new Error('level2');
    level1.cause = level2;
    (level2 as any).code = '42P01';
    const { sqlstate } = extractPostgresSqlState(base);
    assert.equal(sqlstate, '42P01');
  });

  it('extracts from mixed Error and non-Error cause chain', () => {
    const outer = new Error('outer');
    const middle: any = { driverError: {} };
    middle.cause = { code: '23505' };
    outer.cause = middle;
    const { sqlstate } = extractPostgresSqlState(outer);
    assert.equal(sqlstate, '23505');
  });

  it('returns null for primitive inputs', () => {
    const { sqlstate } = extractPostgresSqlState(null);
    assert.equal(sqlstate, null);
    const { sqlstate: sqlstate2 } = extractPostgresSqlState(42);
    assert.equal(sqlstate2, null);
  });

  it('sanitizes diagnostic messages', () => {
    assert.ok(
      sanitizeDiagnosticMessage('postgres://user:pass@host:5432/db').includes(
        '[database type redacted]',
      ),
    );
    assert.ok(
      sanitizeDiagnosticMessage('connection to /var/run/postgresql failed').includes(
        '[path redacted]',
      ),
    );
    assert.ok(
      !sanitizeDiagnosticMessage('Error: duplicate key').includes(
        '[value redacted]',
      ),
    );
  });
});
