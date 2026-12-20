# Incident Intelligence AI

**Every Incident Teaches. Every Resolution Makes You Smarter.**

Incident Intelligence AI is a multi-tenant incident response application. Teams report incidents, review AI-generated investigation hypotheses, approve recommended actions, record outcomes, and retain lessons for later investigations.

## Technology stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, Recharts, Lucide React, and Three.js.
- **Backend:** Node.js 22+, Express, WebSockets, Zod, Helmet, and rate limiting.
- **Database:** PostgreSQL 18, `pg`, Drizzle ORM, and version-controlled SQL migrations.
- **Authentication:** Firebase Google Sign-In in the browser and Firebase Admin ID-token verification on the server.
- **AI:** Gemini via `@google/genai` for investigations and embeddings.
- **Memory:** Hindsight Cloud when configured, with a PostgreSQL/Gemini vector fallback.
- **Package manager:** Bun; `bun.lock` is the canonical dependency lockfile.

## Architecture

The browser application is served by the Express server. Firebase ID tokens protect API requests; server-side authorization enforces role and organization boundaries. Incident, recommendation, audit, runbook, and memory data are stored in PostgreSQL. Gemini can retrieve organization-scoped Hindsight memories and runbooks to produce hypotheses and read-only diagnostic suggestions. Recommendations remain behind a human approval gate; AI-generated commands are not automatically executed.

`server.ts` is the HTTP and WebSocket entry point. Frontend routes live in `src/App.tsx` and customer-facing pages in `src/pages/`. `src/db/schema.ts` defines the PostgreSQL schema. Checked-in SQL migrations live under `drizzle/`; the server applies pending migrations at startup while holding a PostgreSQL advisory lock, before accepting requests. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md), and [docs/SECURITY.md](docs/SECURITY.md) for details.

## Requirements

- Node.js 22 or newer.
- Bun 1.4 or newer.
- PostgreSQL 18 for local development and database-backed workflows.
- A Firebase project with Google Sign-In enabled.
- A Gemini API key for AI investigations and embeddings.
- Optional Hindsight Cloud URL and API key.
- Docker Desktop is optional if you want to run the included local PostgreSQL service.

## Installation and environment setup

1. Install the locked dependencies:

   ```sh
   bun install --frozen-lockfile
   ```

2. Copy the environment template and set local PostgreSQL credentials and the Gemini key. On Windows PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

   On macOS/Linux:

   ```sh
   cp .env.example .env
   ```

   Replace every `replace-with-...` value. `HINDSIGHT_BASE_URL` and `HINDSIGHT_API_KEY` may remain blank to use the PostgreSQL fallback. Never put real credentials in `.env.example` or commit `.env`.

3. Create the Firebase client configuration expected by the application:

   ```powershell
   Copy-Item firebase-applet-config.example.json firebase-applet-config.json
   ```

   On macOS/Linux:

   ```sh
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```

   Replace its placeholder values with your Firebase web app configuration and authorize your development hostname in Firebase Authentication settings. This project ZIP intentionally omits the real `firebase-applet-config.json`.

4. Start a disposable local PostgreSQL 18 instance, or configure `.env` to use a separate development database:

   ```sh
   docker compose up -d postgres
   ```

   Confirm `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` target that local database before starting the application. Do not use production credentials for local testing.

5. Start the development server:

   ```sh
   bun run dev
   ```

   The application is available at `http://localhost:3000`. The server runs pending checked-in migrations on startup. Migrations change the configured database schema, so point the application only at a disposable/local database during setup.

## Common commands

```sh
bun run dev
bun run lint
bun run test
bun run test:migrations
bun run test:integration
bun run build
bun run preview
```

`bun run lint` performs the TypeScript check. Unit tests ignore normal application database and external-service credentials. Database integration tests skip unless explicitly enabled with dedicated test-only environment variables.

For PostgreSQL integration tests, configure `TEST_SQL_*` for a loopback database ending in `_integration_test` and set `RUN_POSTGRES_INTEGRATION_TESTS=true`. Migration tests require a separate disposable database ending in `_migration_test` via `MIGRATION_TEST_SQL_*` and `RUN_POSTGRES_MIGRATION_TESTS=true`.

Gemini and Hindsight Cloud tests use only `TEST_GEMINI_API_KEY`, `TEST_HINDSIGHT_BASE_URL`, and `TEST_HINDSIGHT_API_KEY`, with their corresponding explicit test flags. Do not configure production credentials for tests.

## Running with Docker Compose

After creating and configuring `.env` and `firebase-applet-config.json`, build and start the application and local PostgreSQL service:

```sh
docker compose up --build
```

The Compose app service connects to the `postgres` container. Stop the services with `docker compose down`; the named local database volume is retained unless explicitly removed.

## Production and deployment

The `Dockerfile` builds the Vite frontend and runs the existing Express application. `render.yaml` describes the Render service and database references; review every proposed resource and database target before syncing a Blueprint. Production startup uses the existing versioned migration runner. Never run Drizzle schema-push commands against production, reset the database, or include local environment/config files in deployment archives.

Health endpoint:

```text
GET /api/health
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for development operations and [docs/NEBULA_ENGINE.md](docs/NEBULA_ENGINE.md) for the decorative particle engine. The Hindsight Memory Explorer graph is an independent SVG visualization.

## Project contents and secret handling

- `.env.example` and `firebase-applet-config.example.json` contain placeholders only.
- Real `.env*` files and `firebase-applet-config.json` are local configuration and must not be submitted.
- Never include Firebase service-account JSON, database passwords, API keys, tokens, or private keys in source archives.
- `dist/`, `node_modules/`, caches, and the Git history are not source deliverables.
