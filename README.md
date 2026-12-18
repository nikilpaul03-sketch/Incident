# Incident Intelligence AI

**Every Incident Teaches. Every Resolution Makes You Smarter.**

An autonomous incident response platform powered by persistent **Hindsight** memory, **Gemini** reasoning & vector embeddings, **Cloud SQL for PostgreSQL**, and **Firebase Authentication**.

---

## Architecture Overview

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router, TanStack Query, Recharts, Lucide Icons.
- **Backend**: Node.js + Express (`server.ts`), Drizzle ORM (`pg.Pool`), hardened WebSocket (`/ws/incidents`) with origin validation, rate limiting, and keepalive pings, Helmet security headers (CSP in production + `COOP: same-origin-allow-popups`), strict CORS allowlist, and per-route rate limiters.
- **Authentication**: Singleton `AuthController` (`src/lib/authController.ts`) fixing `auth/cancelled-popup-request` via an in-flight mutex, `browserLocalPersistence`, mobile `signInWithRedirect` + `getRedirectResult()`, desktop `signInWithPopup` with redirect fallback, and a 6-state auth machine (`initializing | unauthenticated | authenticating | authenticated | logging_out | error`).
- **4-Role RBAC**: Least-privilege `owner`, `admin`, `engineer`, and `member` hierarchy stored in PostgreSQL (`users`, `memberships`, `invitations`). New registrations default to `member`; org creators receive `owner` for their own isolated workspace; verified invited emails auto-join with the invited role.
- **Database (PostgreSQL)**: 21 normalized tables (including `invitations` and soft-delete `deleted_at` columns on `incidents` and `runbooks`), foreign keys, composite indexes, and transactions for critical multi-step mutations.
- **Hindsight Memory Engine (`src/services/hindsight.ts`)**: Strictly separates external **Hindsight Cloud** (`hindsight_cloud` / `hindsight_cloud_empty`) from **PostgreSQL + Gemini vector fallback** (`postgres_gemini_vector`), protected by a circuit breaker and zero synthetic IDs.
- **AI Agent Safety (`src/services/gemini.ts` + `src/lib/security.ts`)**: Secret/PII log redaction, `<untrusted_data>` prompt-injection delimiters, destructive command filtering (read-only diagnostics only), circuit breaker + bounded retries, and mandatory human approval gate.

---

## Local Development & Environment Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables based on `.env.example` (never commit real secrets):
   - `GEMINI_API_KEY` (required for server-side Gemini reasoning and `gemini-embedding-2` vectors)
   - `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (Cloud SQL PostgreSQL)
   - `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY` (optional external Hindsight Cloud server)
   - `APP_URL`, `CORS_ALLOWED_ORIGINS` (explicit trusted origins for CORS & WebSocket checks)
3. Push Drizzle schema to PostgreSQL:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. Start development server on port `3000`:
   ```bash
   npm run dev
   ```

## Firebase Google Auth Authorized Domains

Ensure the deployed production hostname, staging preview hostname, and `localhost` are added under:
**Firebase Console → Authentication → Settings → Authorized domains**

## Testing & Verification

- Type check: `npm run lint`
- Production build: `npm run build`
- Core & security unit tests: `npx tsx --test tests/core.test.ts tests/security.test.ts`
- Live integration suite (requires DB + Gemini env): `npx tsx --test tests/integration.test.ts`
- Dependency audit: `bun audit` (note: `drizzle-kit@0.31.11` carries a dev/CLI-only moderate advisory inside `@esbuild-kit/esm-loader -> esbuild@0.18.20`)

## Database Backup & Recovery (PostgreSQL)

### Logical Backup (`pg_dump`)
```bash
PGPASSWORD="$SQL_ADMIN_PASSWORD" pg_dump \
  -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" \
  -Fc --no-owner --no-acl \
  -f "backup-incident-ai-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### Restore & Verification (`pg_restore`)
```bash
PGPASSWORD="$SQL_ADMIN_PASSWORD" pg_restore \
  -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" \
  --clean --if-exists --no-owner --no-acl \
  backup-incident-ai-YYYYMMDDTHHMMSSZ.dump
```
After restore, verify table counts and run `GET /api/health?deep=1`.

### Cloud SQL Managed Backups
Enable automated daily backups and Point-in-Time Recovery (PITR) in Google Cloud Console for the Cloud SQL instance (`asia-southeast1`), and test restores into a staging instance quarterly.

## Deployment

```bash
npm run build
NODE_ENV=production npm start
```

Docker & Compose manifests (`Dockerfile`, `docker-compose.yml`) and GitHub Actions CI (`.github/workflows/ci.yml`) are included.
