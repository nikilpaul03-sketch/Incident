# Development & Operations — Incident Intelligence AI

All commands below match `package.json`, `.env.example`, `.github/workflows/ci.yml`, and `README.md`. **Do not invent scripts that do not exist in `package.json`.**

---

## 1. Prerequisites & Tooling Note

- Node.js 22 (matches `.github/workflows/ci.yml`)
- PostgreSQL 18 (local or Cloud SQL) — matches AI Studio managed database major version
- Firebase project with Google Sign-In enabled
- Gemini API key (`GEMINI_API_KEY`)
- Optional: External Hindsight Cloud server (`HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY`)
- Docker Desktop for Windows (for local PostgreSQL via Docker Compose)

> **Environment Note (2026-12-19):** Node `v20.18.0` and npm `10.8.2` are located at `C:\Users\Santhosh\node\node-v20.18.0-win-x64` (not on default PATH). `bun` and `docker` are not installed; `C:\Program Files\Git\bin\git.exe` is installed, though no `.git/` directory is initialized in this workspace. `npm run lint`, `npx tsx --test tests/core.test.ts tests/security.test.ts` (13/13), and `npm run build` passed on 2026-12-19. Live `tests/integration.test.ts` requires `.env` / PostgreSQL / `GEMINI_API_KEY`.

---

## 2. Installation & Environment Setup

```bash
bun install --frozen-lockfile
# Note: bun.lock is the canonical lockfile (no package-lock.json exists).
# Plain `npm install` hits an ERESOLVE conflict between devDependencies.esbuild@^0.25.0
# and vite@8.4.4 peerOptional esbuild@"^0.27.0 || ^0.28.0". Use Bun or --legacy-peer-deps.
```

### Local Development Database (PostgreSQL 18 via Docker Compose)

The project includes a `docker-compose.yml` that provides a local PostgreSQL 18 database for development. This is **separate** from the Google AI Studio managed Cloud SQL Developer Edition database used at runtime.

```bash
# 1. Install Docker Desktop for Windows
#    https://www.docker.com/products/docker-desktop/

# 2. Copy local development environment template
copy .env.local .env

# 3. Start local PostgreSQL 18 (persistent volume incident_pgdata18)
docker compose up -d postgres

# 4. Wait for health check (5-15 seconds)
docker compose ps
# Should show: postgres (healthy)

# 5. Push schema to local database (if empty or after migrations)
npx drizzle-kit push --config=src/db/drizzle.config.ts

# 6. Start the development server ON WINDOWS HOST (not in Docker)
# IMPORTANT: App runs on Windows host, connects to 127.0.0.1:5432
npm run dev
# Server runs on http://localhost:3000

# Alternative: Run everything in Docker Compose (including app)
# docker compose up -d
```

**Critical:** When running `npm run dev` on Windows host (not inside Docker), the `.env` must use `SQL_HOST=127.0.0.1` because the PostgreSQL port is mapped to `127.0.0.1:5432` on the host. The `.env.local` template already has this correct.

### Environment Configuration Files

| File | Purpose | Commit? |
|------|---------|---------|
| `.env.example` | Template showing all required variables (no secrets) | Yes |
| `.env` | **Active** configuration — never commit | No |
| `.env.local` | Local Docker Compose template (copy to `.env`) | No |

**Important:** The managed AI Studio runtime injects its own `SQL_*` variables (Cloud SQL connection). The local `.env` uses Docker Compose networking (`SQL_HOST=postgres`, port 5432). These are completely separate databases.

| Variable | Local Docker Compose | Managed AI Studio Runtime |
|---|---|---|
| `SQL_HOST` | `postgres` (container name) | Injected by Cloud SQL connector |
| `SQL_PORT` | `5432` | Injected by Cloud SQL connector |
| `SQL_USER` | `postgres` | Injected by Cloud SQL connector |
| `SQL_PASSWORD` | `postgres` | Injected by Cloud SQL connector |
| `SQL_DB_NAME` | `incident_intelligence` | Injected by Cloud SQL connector |
| `SQL_ADMIN_USER` | `postgres` | Injected by Cloud SQL connector |
| `SQL_ADMIN_PASSWORD` | `postgres` | Injected by Cloud SQL connector |

### Preserved Runtime Variables (Injected by AI Studio)

These are **not** set in `.env.local` — they come from the AI Studio secrets at runtime:
- `GEMINI_API_KEY`
- `HINDSIGHT_BASE_URL`
- `HINDSIGHT_API_KEY`
- `APP_URL`
- `CORS_ALLOWED_ORIGINS`

Copy `.env.local` to `.env` and the preserved runtime variables will remain in your active `.env` if already present.

---

## 3. Actual `package.json` Scripts

| Command | Underlying Script | Purpose |
|---|---|---|
| `npm run dev` | `tsx server.ts` | Start Express + Vite dev server on `PORT` (default `3000`) |
| `npm start` | `tsx server.ts` | Start Express server (`NODE_ENV=production npm start` serves `dist/`) |
| `npm run build` | `vite build` | Build production frontend into `dist/` (copies `src/assets`) |
| `npm run preview` | `vite preview` | Preview built frontend locally |
| `npm run lint` | `tsc --noEmit` | Run TypeScript type check |
| `npm run clean` | `rm -rf dist server.js` | Remove build artifacts (POSIX syntax) |

*Note: There is **no** `test` script in `package.json`.*

---

## 4. Database Migrations & Backups

### Production Migrations

Version-controlled SQL migrations are generated from `src/db/schema.ts` into `drizzle/`.
In production, the server applies pending migrations before accepting requests using the
existing PostgreSQL pool and a session-level advisory lock. Failed migrations prevent startup.
Do not run `drizzle-kit push` against production.

For a read-only migration tracking check before deployment, temporarily set
`DB_MIGRATIONS_PREFLIGHT_ONLY=true` in the Render service environment. Startup logs the
database, migration schema/table state, marker count/timestamp, migration journal/hash
comparison, and application table counts. It skips migrations, returns `503` for application
API routes except `GET /api/health`, and closes WebSocket connections. Remove the flag after
reviewing the logs before enabling production migrations.

### Push Schema (`src/db/drizzle.config.ts`)
```bash
npx drizzle-kit push --config=src/db/drizzle.config.ts
```
Requires `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, and `SQL_ADMIN_PASSWORD` in `.env`.

**Critical:** Only run schema push against the **local development database** (Docker Compose). Never run against the managed AI Studio Cloud SQL database.

### Logical Backup / Restore (from `README.md`)
```bash
# Backup (local database)
PGPASSWORD="$SQL_ADMIN_PASSWORD" pg_dump \
  -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" \
  -Fc --no-owner --no-acl \
  -f "backup-incident-ai-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Restore (local database)
PGPASSWORD="$SQL_ADMIN_PASSWORD" pg_restore \
  -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" \
  --clean --if-exists --no-owner --no-acl \
  backup-incident-ai-YYYYMMDDTHHMMSSZ.dump
```
After restore, verify connectivity via `GET /api/health?deep=1`.

---

## 5. Testing Commands

| Suite | File(s) | Command | Requirements |
|---|---|---|---|
| Core unit tests | `tests/core.test.ts` | `npx tsx --test tests/core.test.ts` | None (pure unit) |
| Security regression tests | `tests/security.test.ts` | `npx tsx --test tests/security.test.ts` | None (pure unit) |
| Core + Security (CI) | Both above | `npx tsx --test tests/core.test.ts tests/security.test.ts` | None |
| Live integration suite | `tests/integration.test.ts` | `npx tsx --test tests/integration.test.ts` | Live PostgreSQL + `GEMINI_API_KEY` |

*Note: `tests/core.test.ts` now verifies all 21 exported table names (including `invitations`), canonical AI model allowlist, and Nebula determinism. `tests/security.test.ts` includes single-use `WsTicketStore` verification.*

---

## 6. Deployment & CI

### Production Run
```bash
npm run build
NODE_ENV=production npm start
```

### GitHub Actions (`.github/workflows/ci.yml`)
Runs on push/PR to `main` on `ubuntu-latest` (Bun 1.2 + Node 22):
1. `bun install --frozen-lockfile` (matches repository `bun.lock`)
2. `npm run lint` (`tsc --noEmit`)
3. `npx tsx --test tests/core.test.ts tests/security.test.ts`
4. `npm run build` (`vite build`)
5. Conditional `npx tsx --test tests/integration.test.ts` when `SQL_HOST` and `GEMINI_API_KEY` secrets are configured.

### Docker Compose (`docker-compose.yml` + `Dockerfile` + `.dockerignore`)
- Multi-stage `Dockerfile` installs locked deps with `oven/bun:1.2-alpine`, builds frontend with `node:22-alpine`, and runs `./node_modules/.bin/tsx server.ts` as the non-root `node` user with an `/api/health` healthcheck.
- `docker-compose.yml` runs `postgres:18-alpine` (matches AI Studio managed major version) and `app`. The unused `redis:7-alpine` service was removed (Redis is not installed or used by application code).

### Dependency Audit
- `drizzle-kit@0.31.11` is the latest release on npm and still depends on `@esbuild-kit/esm-loader -> @esbuild-kit/core-utils -> esbuild@0.18.20` (confirmed dev/CLI-only; only imported in `src/db/drizzle.config.ts`). Runtime uses `tsx` → `esbuild@0.28.2`. No unsafe override was added.

---

## 7. Verification Checklist

### Local Development
- [ ] Docker Desktop running
- [ ] `docker compose up -d postgres` → `postgres (healthy)`
- [ ] `npx drizzle-kit push --config=src/db/drizzle.config.ts` completes
- [ ] `npm run dev` starts without errors
- [ ] `curl http://localhost:3000/api/health?deep=1` returns `databaseConnected: true`
- [ ] `npm run lint` exits 0
- [ ] `npm run build` exits 0
- [ ] `npx tsx --test tests/core.test.ts tests/security.test.ts` → 13/13 pass

### Managed AI Studio Runtime (when deployed)
- [ ] AI Studio injects `SQL_*` variables from Cloud SQL connector
- [ ] `GET /api/health?deep=1` returns `databaseConnected: true`
- [ ] Firebase Google Sign-In works
- [ ] Hindsight Cloud reachable (if configured)
- [ ] Nebula 3D engine renders on `/`, `/app/investigator`, `/app/demo`
