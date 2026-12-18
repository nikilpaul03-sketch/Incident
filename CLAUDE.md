# CLAUDE.md — Incident Intelligence AI

**Tagline:** *Every Incident Teaches. Every Resolution Makes You Smarter.*

This file is the permanent development instruction manual for **Incident Intelligence AI**. Keep it concise; follow links to `docs/` for deep technical reference.

---

## 1. Project Overview

**Problem:** Production incidents repeat across teams because triage knowledge, failed attempts, and verified remediations are lost in chat threads and postmortems.

**Purpose:** An autonomous, multi-tenant incident response platform that retains every incident and outcome in persistent **Hindsight** memory, recalls relevant historical evidence during triage, reflects on recurring patterns, and uses **Gemini** tool-calling to propose evidence-backed root-cause hypotheses and safe read-only diagnostics—always gated by human approval.

**Target Users:** SREs, Platform/On-Call Engineers, Engineering Managers, and Workspace Admins/Owners.

**Core Workflows:**
1. Authenticate via Firebase Google Sign-In (`AuthController` → backend ID token verification → isolated org workspace + seeded starter data).
2. Ingest incidents & logs (manual paste or validated file upload with secret redaction).
3. Run AI Investigation (`POST /api/ai/investigate`) — Gemini calls `recall_hindsight_memory` and `search_operational_runbooks`, returning ranked hypotheses and safe read-only diagnostic commands.
4. Human Approval Gate (`POST /api/ai/recommendations/:recId/approve`) — engineers approve or reject remediations; no auto-execution of AI commands.
5. Resolve & Retain (`POST /api/incidents/:id/resolve`, `POST /api/memory/retain`) — records worked/failed/partial attempts into Hindsight memory and generates postmortems (`POST /api/ai/postmortem/:incidentId`).
6. Interactive Demo (`DemoPage` / `src/services/demoScenario.ts`) — 5-step resettable sandbox (*Watch Your AI Get Smarter*) isolated with `isDemo = true`.

---

## 2. Verified Technology Stack

Only technologies verified in `package.json` and source files are listed:

- **Frontend:** React `^19.0.1`, TypeScript `^7.0.2` (dev), Vite `^8.3.0`, Tailwind CSS `^4.3.3` (`@tailwindcss/vite`), React Router `^7.18.8`, TanStack Query `^5.108.8`, Framer Motion `^15.0.3`, Recharts `^3.11.3`, Lucide React `^0.546.0`
- **3D Visuals:** Three.js `0.158.0` (`@types/three: 0.158.3`), Web Workers (`src/lib/particle-field/worker.ts`)
- **Backend:** Node.js + Express `^4.21.2`, `tsx` `^4.21.0`, `ws` `^8.23.3` (WebSocket), `helmet` `^9.0.0`, `express-rate-limit` `^8.7.6`, `zod` `^4.6.7`, `dotenv` `^17.2.3`
- **Database:** PostgreSQL (Cloud SQL target) via `pg` `^8.23.1`, Drizzle ORM `^0.45.4`, `drizzle-kit` `^0.31.11`
- **Auth & AI:** Firebase client `^13.5.1`, Firebase Admin `^14.7.0`, `@google/genai` `^2.4.0` (Gemini)
- **Memory:** External Hindsight Cloud HTTP API (optional, via `fetch`) + PostgreSQL/Gemini vector fallback
- **Testing & CI:** Node built-in test runner (`node:test` via `npx tsx --test`), GitHub Actions (`.github/workflows/ci.yml`)
- **Deployment manifests:** `Dockerfile` (multi-stage Bun deps + Node 22 build/runtime), `.dockerignore`, and `docker-compose.yml` (`postgres:16-alpine` + `app`; unused `redis:7-alpine` removed)

---

## 3. Repository Map & Detailed Documentation

- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — Full system architecture, frontend routes, Express API surface, 21-table Drizzle schema, auth/RBAC/multi-tenancy, WebSocket, and uploads.
- **[docs/SECURITY.md](docs/SECURITY.md)** — Security controls, secret redaction, prompt-injection defense, destructive command filter, upload validation, audit logs, and known trade-offs.
- **[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)** — Firebase Auth/Admin, Gemini AI (`gemini-3.5-flash-lite`, `gemini-embedding-2`), Hindsight Cloud (`retain`/`recall`/`reflect`) vs. PostgreSQL fallback, and circuit breakers.
- **[docs/NEBULA_ENGINE.md](docs/NEBULA_ENGINE.md)** — Three.js r158 Nebula particle engine, deterministic seed `1514593042`, worker pipeline, page integrations, independent Memory Explorer SVG graph rule, and verified bugs in `engine.ts`.
- **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** — Exact `package.json` scripts, environment variables, Drizzle schema push, backups, CI, and testing commands.

Existing repo docs (historical/context): `README.md`, `walkthrough.md`, `NEBULA_INTEGRATION_FINAL_REPORT.md`.

---

## 4. Security Rules — NEVER VIOLATE

1. **Never** expose API keys, service credentials, or tokens in client bundles, logs, or responses.
2. **Never** commit `.env` files (keep `.env*` ignored; only `.env.example` is tracked).
3. **Never** hardcode credentials or secrets in source code.
4. **Never** disable Firebase authentication or backend `adminAuth.verifyIdToken()` to fix UI issues.
5. **Never** weaken CORS (never use `*` with credentials) or remove Helmet / CSP / `COOP: same-origin-allow-popups`.
6. **Never** bypass 4-role RBAC (`owner > admin > engineer > member`) or trust frontend-supplied roles.
7. **Never** weaken `organizationId` tenant isolation in SQL queries, WebSocket rooms, or Hindsight `bankId` scoping.
8. **Never** mix Hindsight memory between organizations.
9. **Never** auto-execute AI-generated commands or remove `sanitizeDiagnosticCommands()` / `isDestructiveCommand()`.
10. **Never** remove `writeAuditLog()` calls or bypass the human approval gate on remediation recommendations.
11. **Never** expose confidential logs, raw stack traces in production, or unredacted secrets.
12. **Never** replace real integrations (Firebase, Gemini, Hindsight, PostgreSQL) with mock/fake success responses.
13. **Never** confuse PostgreSQL fallback (`postgres_gemini_vector`) with successful external Hindsight Cloud operations (`hindsight_cloud` / `hindsight_cloud_empty`).

---

## 5. Development Commands (`package.json`)

Actual scripts only (see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for full details):

- Dev / Start server: `npm run dev` / `npm start` (`tsx server.ts`, port `3000` default)
- Production build: `npm run build` (`vite build`)
- Preview build: `npm run preview` (`vite preview`)
- TypeScript check: `npm run lint` (`tsc --noEmit`)
- Clean: `npm run clean` (`rm -rf dist server.js`)
- Unit & security tests: `npx tsx --test tests/core.test.ts tests/security.test.ts`
- Live integration test (requires DB + Gemini env): `npx tsx --test tests/integration.test.ts`
- Schema push: `npx drizzle-kit push --config=src/db/drizzle.config.ts`

*(No `test` script exists in `package.json`; use `npx tsx --test` directly.)*

---

## 6. Rules for Future Claude Code Sessions

1. Read `CLAUDE.md` (and relevant `docs/*.md`) before making changes.
2. Inspect the actual existing files before implementing anything.
3. Check `git status` before modifying files (if `git` is installed in the environment).
4. Preserve all existing working functionality and user data.
5. Do not rebuild working modules unnecessarily.
6. Do not replace real integrations with mocks or fake fallbacks.
7. Do not change `src/db/schema.ts` without a documented reason and migration plan.
8. Keep the **Hindsight Memory Explorer** SVG graph (`src/pages/MemoryExplorerPage.tsx`) completely independent of the decorative **Nebula 3D Particle Engine**.
9. Preserve `src/lib/particle-field/generators.js` verbatim (deterministic seed `1514593042`) and its original shader behavior.
10. Make changes incrementally; keep edits minimal and scoped.
11. Test all affected functionality and run security regression tests (`tests/security.test.ts`).
12. Report incomplete work, unexecuted checks, and blockers honestly.
13. Update documentation (`CLAUDE.md` / `docs/*.md`) whenever architecture or contracts change.
14. **Never** claim a build, typecheck, test, or browser verification passed unless actually executed.
15. Request human interaction when real Google authentication, live Cloud SQL/Hindsight access, or visual browser verification is required.

---

## 7. Current Project Status (Verified vs. Pending)

### Directly Verified & Executed (2026-12-19)
- **TypeScript typecheck (`npm run lint` / `tsc --noEmit`):** **PASSED** (`exit 0`, zero errors) after fixing `server.ts` role normalization, `generators.d.ts` `EvalParticleField`, and `gemini.ts` `interactions.create` stream union typing.
- **Core & Security unit tests (`npx tsx --test tests/core.test.ts tests/security.test.ts`):** **PASSED** (`13/13 pass, 0 fail`). Covers all 21 schema tables (including `invitations`), canonical AI model allowlist, byte-identical Nebula determinism, RBAC, secret redaction, prompt-injection wrapper, destructive command stripping, upload validation, circuit breaker/retry, Firebase error mapper, and single-use `WsTicketStore`.
- **Production build (`npm run build` / `vite build`):** **PASSED** (`exit 0`, `1.31s`) producing code-split `dist/assets/engine-*.js` (522 kB), `dist/assets/worker-*.js` (12.4 kB), `dist/assets/MemoryExplorerPage-*.js` (20.8 kB), `dist/assets/AnalyticsPage-*.js` (19.8 kB), `dist/assets/index-*.js` (1.18 MB), CSS, and copied `src/assets/images/*`.
- **Nebula 3D Engine fixed** (`src/lib/particle-field/engine.ts`, `worker.ts`, `generators.d.ts`): standardized `archetype` worker contract, strict `ArrayBuffer` reconstruction & validation (`pulse?: number` matching actual generator output), `autoRotate` casing, `setIntensity`/`setGather`/`setPaused` encapsulation, `prefers-reduced-motion` static frame, `useBloom`, rAF cancellation & full GPU disposal. `generators.js` verified **untouched** (SHA-256 `B0825A80E58E8C6E9DF779AF014E6C2BDB675877FE2570A2CDDB4ED0BF54BF88`).
- **Gemini AI hardened & unified** (`src/lib/aiConfig.ts`, `src/services/gemini.ts`, `src/db/schema.ts`, `src/services/bootstrap.ts`, `src/pages/SettingsPage.tsx`): single canonical model `gemini-3.5-flash-lite`, `assertGeminiAvailable()`, `withTimeout()`, transient-only retries, `wrapUntrustedTelemetry()` across all prompt paths (no double-wrapping), Zod structured output validation, and tool allowlist.
- **WebSocket single-use ticket auth** (`src/lib/wsTickets.ts`, `server.ts`, `src/lib/api.ts`, `src/context/AuthContext.tsx`): `POST /api/ws/ticket` issues 30s single-use SHA-256-hashed tickets; raw Firebase ID tokens are no longer placed in WebSocket URLs.
- **Deployment & CI reconciled** (`Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.github/workflows/ci.yml`): multi-stage Dockerfile using `bun install --frozen-lockfile` + Node 22 runtime, unused `redis:7-alpine` removed from Compose, CI updated to match `bun.lock` with conditional integration test step.
- **Real `npm` compatibility findings:**
  - Plain `npm install` hits `ERESOLVE` (`devDependencies.esbuild@^0.25.0` vs. `vite@8.4.4` `peerOptional esbuild@^0.27.0 || ^0.28.0`) — use `bun install --frozen-lockfile` (matching `bun.lock`).
  - `npm` audit reported **4 moderate vulnerabilities** (`drizzle-kit@0.31.11` is latest on npm and pulls `@esbuild-kit/esm-loader -> @esbuild-kit/core-utils -> esbuild@0.18.20`, dev/CLI-only). No unsafe override applied.
  - Several packages (`firebase-admin@14.7.0`, `helmet@9.0.0`, `vite@8.4.4`, `@firebase/*`) declare Node `>=22` (or `>=24.12.0` for `@firebase/*`); local verification ran on Node `v20.18.0` with engine warnings.

### Remaining Technical Notes
- **Single-process WS ticket store:** Migrate `WsTicketStore` to shared storage (e.g., PostgreSQL/Redis) before scaling to multiple backend replicas.
- **Large main chunk warning:** `dist/assets/index-*.js` is `1,175.95 kB` (`339.39 kB` gzip) — consider additional route-level code splitting later.
- **Vite config warning:** `vite.config.ts` uses `__dirname` (Vite 8 recommends `import.meta.dirname`).
- **Git repo not initialized:** No `.git/` directory exists in the workspace root.
- **Stray 0-byte files:** `engine.tsx` and `untitled.tsx` exist in root (left untouched).

### Pending Live & Browser Verification (Requires External Credentials / Browser)
- **Live integration suite (`tests/integration.test.ts`):** Not executed — no `.env` / PostgreSQL Cloud SQL / `GEMINI_API_KEY` / external Hindsight Cloud credentials in this environment.
- **Interactive browser verification:** Not executed — requires browser UI + real Google OAuth sign-in, testing live WebGL Nebula rendering/FPS across desktop & mobile, `prefers-reduced-motion`, Hindsight Memory Explorer SVG graph, WebSocket ticket handshake, and all 13 app modules end-to-end.
- **Docker image build (`docker build`):** Not executed — `docker` is not installed locally.
