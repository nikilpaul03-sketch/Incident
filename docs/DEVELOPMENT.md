# Development & Operations

## Prerequisites

- Node.js 22 or newer.
- Bun 1.4 or newer (`bun.lock` is the canonical lockfile).
- PostgreSQL 18 for database-backed workflows.
- Firebase project with Google Sign-In enabled.
- Gemini API key for AI investigations and embeddings.
- Optional Hindsight Cloud credentials.
- Docker Desktop for the included local PostgreSQL service, if desired.

## Install and configure

```sh
bun install --frozen-lockfile
```

Copy `.env.example` to `.env`, replace the local database and Gemini placeholders, and create `firebase-applet-config.json` from `firebase-applet-config.example.json`. Both files are local-only configuration. Bun loads `.env` and `.env.local`; for duplicate keys, `.env.local` overrides `.env`, while process-level environment variables take precedence over both. The ZIP includes only placeholders, not actual Firebase API keys or environment values.

`bun test` runs with `NODE_ENV=test`; Bun does not use `.env.local` in that mode and may load `.env`. Unit tests ignore the normal `SQL_*` database settings and external API credentials, even if they are present in `.env`. PostgreSQL, Gemini, and Hindsight integration tests are opt-in and require separate `TEST_*` settings. They never fall back to `SQL_*`, `GEMINI_API_KEY`, or `HINDSIGHT_*`.

For Docker-based local PostgreSQL, confirm the `.env` database settings are local and start the database:

```sh
docker compose --env-file .env.local up -d postgres
```

Use `.env` instead if that is the configuration Bun resolves. Docker Compose does not automatically load `.env.local`, so specify it when using that file. The Compose app service overrides `SQL_HOST` to `postgres`; a development server running on the host should use `127.0.0.1`.

## Commands

| Command | Purpose |
|---|---|
| `bun run dev` | Start the Express + Vite development server (`PORT`, default `3000`) |
| `bun run build` | Build frontend assets into `dist/` |
| `bun run preview` | Preview the built frontend |
| `bun run start` | Start the existing Express server |
| `bun run lint` | TypeScript check (`tsc --noEmit`) |
| `bun test` or `bun run test` | Run unit/security tests; database and external-service integration tests are skipped by default |
| `bun run test:integration` | Run PostgreSQL integration tests when `RUN_POSTGRES_INTEGRATION_TESTS=true` and `TEST_SQL_*` are configured |
| `bun run test:migrations` | Run migration tests when `RUN_POSTGRES_MIGRATION_TESTS=true` and `MIGRATION_TEST_SQL_*` are configured |

Test database hosts must be loopback addresses. Integration database names must end with `_integration_test`; migration database names must end with `_migration_test`. Migration tests apply schema changes and seed synthetic records, so point them only at a newly created disposable database. Do not set these opt-in flags in `.env`.

## Database migrations

Version-controlled SQL files and the Drizzle journal are under `drizzle/`. In production, the server applies pending migrations before accepting requests and uses a PostgreSQL advisory lock to prevent concurrent startup migrations. A failed migration prevents normal startup. Local development does not auto-run migrations; after verifying that the configured host and database are disposable/local, apply the checked-in migrations with `bunx drizzle-kit migrate --config=src/db/drizzle.config.ts`.

Always verify the target database before starting the server. Startup migrations modify schema, so local development must use a disposable/local database. Do not run `drizzle-kit push` or test suites against production. `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD` are only needed by the Drizzle CLI configuration; the application migration runner uses the normal `SQL_USER` connection.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT`, `NODE_ENV` | HTTP port and runtime mode |
| `APP_URL`, `CORS_ALLOWED_ORIGINS` | Allowed application origins |
| `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Application PostgreSQL connection |
| `SQL_POOL_MAX` | Maximum application pool size |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Local Drizzle CLI connection only |
| `GEMINI_API_KEY` | Server-side Gemini access |
| `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY` | Optional external Hindsight Cloud |
| `DISABLE_HMR` | Optional Vite development behavior |
| `TEST_SQL_HOST`, `TEST_SQL_PORT`, `TEST_SQL_USER`, `TEST_SQL_PASSWORD`, `TEST_SQL_DB_NAME` | Explicit loopback PostgreSQL integration-test database (`*_integration_test`) |
| `MIGRATION_TEST_SQL_HOST`, `MIGRATION_TEST_SQL_PORT`, `MIGRATION_TEST_SQL_USER`, `MIGRATION_TEST_SQL_PASSWORD`, `MIGRATION_TEST_SQL_DB_NAME` | Separate disposable migration-test database (`*_migration_test`) |
| `RUN_POSTGRES_INTEGRATION_TESTS`, `RUN_POSTGRES_MIGRATION_TESTS` | Explicit opt-in flags for the corresponding PostgreSQL test suites |
| `RUN_GEMINI_INTEGRATION_TESTS`, `RUN_HINDSIGHT_CLOUD_INTEGRATION_TESTS` | Explicit opt-in flags for isolated external-provider tests |
| `TEST_GEMINI_API_KEY`, `TEST_HINDSIGHT_BASE_URL`, `TEST_HINDSIGHT_API_KEY` | Optional isolated external integration credentials; enabled only by their explicit test flags |

Firebase web-app settings are read from the local `firebase-applet-config.json` file. Do not place a Firebase service-account private key in this file.

## Deployment and health

The Docker image and Render Blueprint use the existing app and versioned migrations. Review `render.yaml` and the target database/resource references before deployment. Health is exposed at `GET /api/health`; a healthy response does not itself verify Gemini or Hindsight operations.

GitHub Actions uses Bun for the lockfile, runs the TypeScript check, tests, and production build. Live integration tests should run only when their test database and API credentials are explicitly configured.
