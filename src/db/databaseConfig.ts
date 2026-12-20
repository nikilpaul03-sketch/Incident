export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  poolMax: number;
}

type Environment = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function parsePort(value: string | undefined, variable: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${variable} must be a valid TCP port.`);
  }
  return port;
}

function requiredValue(environment: Environment, name: string): string {
  const value = environment[name]?.trim();
  if (!value) throw new Error(`${name} is required for database integration tests.`);
  return value;
}

function resolveTestDatabaseConfig(
  environment: Environment,
  migrationTest: boolean,
): DatabaseConfig {
  const prefix = migrationTest ? 'MIGRATION_TEST_SQL_' : 'TEST_SQL_';
  const host = requiredValue(environment, `${prefix}HOST`);
  const port = parsePort(
    requiredValue(environment, `${prefix}PORT`),
    `${prefix}PORT`,
  );
  const user = requiredValue(environment, `${prefix}USER`);
  const passwordVariable = `${prefix}PASSWORD`;
  const password = environment[passwordVariable];
  if (password === undefined) {
    throw new Error(`${passwordVariable} must be set for database integration tests.`);
  }
  const database = requiredValue(environment, `${prefix}DB_NAME`);

  if (!LOOPBACK_HOSTS.has(host.toLowerCase())) {
    throw new Error(`${prefix}HOST must point to a local loopback address.`);
  }
  if (!/^[a-zA-Z0-9_]+$/.test(database)) {
    throw new Error(`${prefix}DB_NAME must be a simple PostgreSQL database name.`);
  }
  if (migrationTest && !database.endsWith('_migration_test')) {
    throw new Error(`${prefix}DB_NAME must end with _migration_test.`);
  }
  if (!migrationTest && !database.endsWith('_integration_test')) {
    throw new Error(`${prefix}DB_NAME must end with _integration_test.`);
  }

  return { host, port, user, password, database, poolMax: 2 };
}

export function resolveDatabaseConfig(
  environment: Environment = process.env,
): DatabaseConfig {
  const integrationTest = environment.RUN_POSTGRES_INTEGRATION_TESTS === 'true';
  const migrationTest = environment.RUN_POSTGRES_MIGRATION_TESTS === 'true';

  if (integrationTest && migrationTest) {
    throw new Error('Run PostgreSQL integration and migration tests separately.');
  }
  if ((integrationTest || migrationTest) && environment.NODE_ENV !== 'test') {
    throw new Error('PostgreSQL integration tests require NODE_ENV=test.');
  }

  if (integrationTest || migrationTest) {
    return resolveTestDatabaseConfig(environment, migrationTest);
  }

  if (environment.NODE_ENV === 'test') {
    return {
      host: '127.0.0.1',
      port: 1,
      user: 'incident_unit_test',
      password: '',
      database: 'incident_intelligence_unit_test',
      poolMax: 1,
    };
  }

  const configuredPoolMax = Number(environment.SQL_POOL_MAX);
  return {
    host: environment.SQL_HOST?.trim() || '127.0.0.1',
    port: Number(environment.SQL_PORT) || 5432,
    user: environment.SQL_USER || 'postgres',
    password: environment.SQL_PASSWORD || '',
    database: environment.SQL_DB_NAME || 'incident_intelligence',
    poolMax:
      Number.isInteger(configuredPoolMax) && configuredPoolMax > 0
        ? configuredPoolMax
        : 15,
  };
}
