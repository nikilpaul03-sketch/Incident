import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDatabaseConfig } from '../src/db/databaseConfig.ts';

test('unit test database config ignores inherited application credentials', () => {
  const config = resolveDatabaseConfig({
    NODE_ENV: 'test',
    SQL_HOST: 'production.example.invalid',
    SQL_PORT: '5432',
    SQL_USER: 'production-user',
    SQL_PASSWORD: 'production-password',
    SQL_DB_NAME: 'incident_intelligence',
  });

  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 1);
  assert.equal(config.user, 'incident_unit_test');
  assert.equal(config.password, '');
  assert.equal(config.database, 'incident_intelligence_unit_test');
});

test('non-test runtime continues to use the application SQL configuration', () => {
  const config = resolveDatabaseConfig({
    NODE_ENV: 'production',
    SQL_HOST: 'cloud-db.example.invalid',
    SQL_PORT: '5433',
    SQL_USER: 'app-user',
    SQL_PASSWORD: 'app-password',
    SQL_DB_NAME: 'incident_intelligence_prod',
    TEST_SQL_HOST: '127.0.0.1',
    TEST_SQL_DB_NAME: 'incident_intelligence_integration_test',
  });

  assert.equal(config.host, 'cloud-db.example.invalid');
  assert.equal(config.port, 5433);
  assert.equal(config.user, 'app-user');
  assert.equal(config.password, 'app-password');
  assert.equal(config.database, 'incident_intelligence_prod');
});

test('integration tests require a dedicated loopback database', () => {
  assert.throws(
    () =>
      resolveDatabaseConfig({
        NODE_ENV: 'test',
        RUN_POSTGRES_INTEGRATION_TESTS: 'true',
        SQL_HOST: '127.0.0.1',
        SQL_DB_NAME: 'incident_intelligence',
      }),
    /TEST_SQL_HOST is required/,
  );

  assert.throws(
    () =>
      resolveDatabaseConfig({
        NODE_ENV: 'test',
        RUN_POSTGRES_INTEGRATION_TESTS: 'true',
        TEST_SQL_HOST: 'db.example.invalid',
        TEST_SQL_PORT: '5432',
        TEST_SQL_USER: 'test-user',
        TEST_SQL_PASSWORD: 'test-password',
        TEST_SQL_DB_NAME: 'incident_intelligence_integration_test',
      }),
    /loopback address/,
  );
});

test('migration tests require a separately named disposable database', () => {
  const config = resolveDatabaseConfig({
    NODE_ENV: 'test',
    RUN_POSTGRES_MIGRATION_TESTS: 'true',
    MIGRATION_TEST_SQL_HOST: '127.0.0.1',
    MIGRATION_TEST_SQL_PORT: '55432',
    MIGRATION_TEST_SQL_USER: 'migration-test-user',
    MIGRATION_TEST_SQL_PASSWORD: 'migration-test-password',
    MIGRATION_TEST_SQL_DB_NAME: 'incident_intelligence_migration_test',
  });

  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 55432);
  assert.equal(config.database, 'incident_intelligence_migration_test');
  assert.throws(
    () =>
      resolveDatabaseConfig({
        NODE_ENV: 'test',
        RUN_POSTGRES_MIGRATION_TESTS: 'true',
        MIGRATION_TEST_SQL_HOST: '127.0.0.1',
        MIGRATION_TEST_SQL_PORT: '5432',
        MIGRATION_TEST_SQL_USER: 'migration-test-user',
        MIGRATION_TEST_SQL_PASSWORD: 'migration-test-password',
        MIGRATION_TEST_SQL_DB_NAME: 'incident_intelligence',
      }),
    /must end with _migration_test/,
  );
});
