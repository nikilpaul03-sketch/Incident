# Architecture — Incident Intelligence AI

This document describes the verified repository architecture of **Incident Intelligence AI**. For permanent session rules and summary status, see [../CLAUDE.md](../CLAUDE.md).

---

## 1. High-Level System Flow

```text
Browser (React 19 + Vite + TanStack Query + Firebase Client SDK + Three.js Nebula)
   │  HTTPS + Bearer <Firebase ID Token>        WSS /ws/incidents?ticket=<single-use>
   ▼                                             ▼
Express Server (server.ts — Helmet, CORS, Rate Limiters, Zod validation)
   ├── requireAuth (Firebase Admin verifyIdToken → PostgreSQL user/org/membership)
   ├── POST /api/ws/ticket (30s single-use SHA-256 hashed WS ticket via src/lib/wsTickets.ts)
   ├── RBAC (requireEngineer / requireAdmin / requireOwner)
   ├── Audit Logger (writeAuditLog → audit_logs)
   ├── AI Pipeline (src/services/gemini.ts → @google/genai)
   ├── Hindsight Memory (src/services/hindsight.ts → Hindsight Cloud API or PG vector fallback)
   ├── Demo Sandbox (src/services/demoScenario.ts — isDemo=true isolation)
   └── Drizzle ORM (src/db/index.ts → pg.Pool max:10) ──► PostgreSQL
```

---

## 2. Frontend Architecture

Entry points: `index.html`, `src/main.tsx`, `src/App.tsx`, `src/index.css`.

### Routing (`src/App.tsx`)
| Route | Page Component | Notes |
|---|---|---|
| `/` | `src/pages/LandingPage.tsx` | Public hero with `NebulaCanvas` (`quality="hero"`) + `MemoryNetworkVisual` |
| `/app` | `src/components/AppShell.tsx` | Auth-gated shell, sidebar nav, org switcher, live WS indicator |
| `/app` (index) | `src/pages/DashboardPage.tsx` | Overview KPIs, active incidents, service health |
| `/app/incidents` | `src/pages/IncidentsPage.tsx` | Incident list (paginated), creation, filters |
| `/app/incidents/:id` | `src/pages/IncidentDetailPage.tsx` | Timeline, logs + file upload, hypotheses, approvals, resolution, postmortem |
| `/app/investigator` | `src/pages/InvestigatorWorkspacePage.tsx` | AI chat & investigation; optional `NebulaCanvas` (`quality="backdrop"`) |
| `/app/investigation` | `src/pages/InvestigatorWorkspacePage.tsx` | Customer-facing alias for the investigator workspace |
| `/app/memory` | `src/pages/MemoryExplorerPage.tsx` | Lazy-loaded; independent `<svg>` Hindsight memory graph (NO Nebula) |
| `/app/lessons` | `src/pages/MemoryExplorerPage.tsx` | Customer-facing Past Lessons alias |
| `/app/demo` | `src/pages/DemoPage.tsx` | 5-step interactive sandbox; `NebulaCanvas` (`quality="progress"`) |
| `/app/runbooks` | `src/pages/RunbooksPage.tsx` | Runbook CRUD, version history, validated file upload |
| `/app/analytics` | `src/pages/AnalyticsPage.tsx` | Lazy-loaded; Recharts visualizations |
| `/app/reports` | `src/pages/AnalyticsPage.tsx` | Customer-facing Reports alias |
| `/app/team` | `src/pages/TeamPage.tsx` | Members, role updates, invitations |
| `/app/security` | `src/pages/SecurityPage.tsx` | Security posture & audit overview |
| `/app/settings` | `src/pages/SettingsPage.tsx` | Org settings (retention, approval gate, AI model) |

### Key Shared Frontend Modules
- `src/context/AuthContext.tsx` — Manages Firebase auth state, workspace profile loading, and authenticated WebSocket connection with exponential backoff and logout cleanup.
- `src/lib/authController.ts` — Singleton mutex controller implementing 6-state auth flow (`initializing | unauthenticated | authenticating | authenticated | logging_out | error`), `browserLocalPersistence`, mobile redirect, desktop popup, and error mapping.
- `src/lib/firebase.ts` — Initializes Firebase client app from `firebase-applet-config.json`; exports `authFetch()` (attaches Bearer token, retries once with forced token refresh on `401`).
- `src/lib/api.ts` — Typed REST client wrapping `authFetch()`.
- `src/components/AppShell.tsx` — Authenticated layout shell, Google Sign-In screen when unauthenticated, WS status indicator, TanStack Query dashboard reuse.
- `src/components/NebulaCanvas.tsx` — Lazy-loads Three.js r158 particle engine (`src/lib/particle-field/engine.ts`). See [NEBULA_ENGINE.md](NEBULA_ENGINE.md).
- `src/components/MemoryNetworkVisual.tsx` — Dedicated landing visual (separate from Nebula and separate from MemoryExplorer SVG graph).
- `src/components/StatusText.tsx`, `Sparkline.tsx`, `PageTransition.tsx`, `ToastProvider.tsx` — UI helpers.

---

## 3. Backend Architecture (`server.ts`)

Single Express + HTTP + WebSocket entry point (`server.ts`, 2,951 lines). In development (`NODE_ENV !== 'production'`), mounts Vite middleware (`createViteServer`). In production, serves static files from `dist/` with SPA fallback (`*` → `dist/index.html`) and JSON `404` for unknown `/api/*` paths.

### Middleware Order
1. `app.set('trust proxy', 1)`
2. `helmet(...)` — Production CSP (Firebase/Google compatible), `COOP: same-origin-allow-popups`, `Referrer-Policy: strict-origin-when-cross-origin`, `COEP: false`, `frameguard: false`
3. Explicit CORS allowlist middleware (`buildAllowedOrigins()`, `isTrustedOrigin()`; rejects untrusted `/api` origins with `403`, never `*`)
4. `express.json({ limit: '2mb' })`
5. Rate limiters (`express-rate-limit`):
   - `apiLimiter` (global `/api`): 180 req/min
   - `aiLimiter`: 24 req/min
   - `memoryLimiter`: 45 req/min
   - `uploadLimiter`: 15 req/min
   - `incidentCreateLimiter`: 30 req/min
6. Route handlers (Zod-validated)
7. Sanitized 4-argument Express error handler returning `{ error, requestId }` (hides stack traces; hides internal error message in production)

### REST API Surface
- **Health:** `GET /api/health` (supports `?deep=1` for DB + Hindsight + circuit states)
- **Auth & Profile:** `GET /api/auth/me`, `PATCH /api/auth/profile`
- **Dashboard & Analytics:** `GET /api/dashboard/overview` returns organization-wide incident KPIs, severity distribution, and a 14-day incident trend from non-demo, non-archived incidents; `GET /api/analytics/overview`
- **Services:** `GET /api/services`, `POST /api/services` (`admin`), `PATCH /api/services/:id` (`admin`), `DELETE /api/services/:id` (`admin`)
- **Incidents:** `GET /api/incidents`, `POST /api/incidents` (`engineer`), `GET /api/incidents/:id`, `PATCH /api/incidents/:id` (`engineer`), `DELETE /api/incidents/:id` (`admin`, soft delete), `POST /api/incidents/:id/logs` (`engineer`), `POST /api/incidents/:id/logs/upload` (`engineer`, `uploadLimiter`), `POST /api/incidents/:id/notes` (`engineer`), `POST /api/incidents/:id/assign` (`engineer`), `POST /api/incidents/:id/resolve` (`engineer`)
- **AI Investigation & Approvals:** `POST /api/ai/investigate` (`engineer`, `aiLimiter`), `POST /api/ai/analyze-logs` (`engineer`, `aiLimiter`), `POST /api/ai/chat` (`engineer`, `aiLimiter`), `POST /api/ai/recommendations/:recId/approve` (`engineer`), `POST /api/ai/postmortem/:incidentId` (`engineer`, `aiLimiter`)
- **Hindsight Memory:** `POST /api/memory/retain` (`engineer`, `memoryLimiter`), `POST /api/memory/recall` (`memoryLimiter`), `POST /api/memory/reflect` (`memoryLimiter`), `GET /api/memory/status`, `GET /api/memory/history`
- **Runbooks:** `GET /api/runbooks`, `GET /api/runbooks/:id/versions`, `POST /api/runbooks` (`engineer`), `POST /api/runbooks/upload` (`engineer`, `uploadLimiter`), `PATCH /api/runbooks/:id` (`engineer`), `DELETE /api/runbooks/:id` (`admin`, soft delete)
- **Team & Invitations:** `GET /api/team`, `GET /api/team/invitations` (`admin`), `POST /api/team/invitations` (`admin`), `DELETE /api/team/invitations/:id` (`admin`), `PATCH /api/team/:userId/role` (`admin` + `canChangeMemberRole` rules)
- **Settings:** `GET /api/settings`, `PATCH /api/settings` (`admin`)
- **Demo Sandbox:** `GET /api/demo/state`, `POST /api/demo/reset`, `POST /api/demo/step`

---

## 4. Database Schema (`src/db/schema.ts` — 21 Tables)

PostgreSQL via `pg.Pool` (`max: 10`, `connectionTimeoutMillis: 15000`) in `src/db/index.ts`. All tenant-scoped tables carry `organizationId` referencing `organizations.id` (`ON DELETE CASCADE`).

| Domain | Tables | Key Features |
|---|---|---|
| Identity & Tenancy | `organizations`, `users`, `memberships`, `invitations` | Unique `organizations.slug`, `organizations.hindsightBankId`, unique `(orgId, userId)` membership, SHA-256 `invitations.tokenHash` |
| Topology | `services` | Unique `(orgId, slug)`, `healthStatus`, `tier`, `ownerUserId` |
| Incident Lifecycle | `incidents`, `incidentEvents`, `incidentLogs`, `incidentAssignments` | Unique `(orgId, incidentKey)`, soft delete `deletedAt`, `isDemo` isolation |
| AI & Resolution | `rootCauseHypotheses`, `remediationRecommendations`, `resolutionAttempts`, `engineerFeedback`, `postmortems` | `approvalStatus` gate (`pending_approval | approved | rejected | executed`), `outcome` (`worked | failed | partial`), unique `postmortems.incidentId` |
| Knowledge | `runbooks`, `runbookVersions` | Soft delete `deletedAt`, version history table |
| Ops & Governance | `integrations`, `auditLogs` | Unique `(orgId, provider)`, indexed `(orgId, createdAt)` audit trail |
| Hindsight Memory | `hindsightMemories`, `hindsightMemoryEdges`, `hindsightRetrievals` | Unique `(orgId, contentHash)` dedupe, `embeddingJson`, `externalMemoryId`, `storageBackend`, `isDemo` |

---

## 5. Authentication, RBAC & Multi-Tenant Isolation

- **Verification:** `requireAuth` (`src/middleware/auth.ts`) validates `Authorization: Bearer <token>` with `adminAuth.verifyIdToken(token)`.
- **User Provisioning:** Upserts into `users` with least-privilege `role: 'member'`.
- **Workspace Join/Create (inside `db.transaction`):**
  1. If no membership exists and `decoded.email_verified === true` matches a valid pending non-expired invitation in `invitations`, auto-joins with the invited role (`admin | engineer | member`, never `owner`) and writes `team.invitation_accepted` audit log.
  2. Otherwise creates a new isolated `organizations` row with dedicated `hindsightBankId: bank-${slugBase}`, assigns `owner` membership, and runs `ensureWorkspaceSeeded()` (`src/services/bootstrap.ts`).
  3. Legacy upgrade path: if an existing org has 0 owners, promotes its earliest `admin` to `owner`.
- **RBAC Hierarchy (`src/lib/security.ts`):** `member` (1) < `engineer` (2) < `admin` (3) < `owner` (4). Enforced via `requireEngineer`, `requireAdmin`, `requireOwner`, and `canChangeMemberRole()`.
- **Tenant Isolation:** Every database query, write, WebSocket room, and Hindsight bank operation uses `req.workspace.organization.id` / `req.workspace.organization.hindsightBankId` derived from the verified server session—never from client request bodies.

---

## 6. AI Investigation Pipeline

Implemented in `src/services/gemini.ts` (details in [INTEGRATIONS.md](INTEGRATIONS.md)):
1. Inputs redacted (`redactSensitiveText`) and wrapped in `<untrusted_data>` tags (`wrapUntrustedTelemetry`).
2. Turn 1: Gemini (`gemini-3.5-flash-lite`) invoked via `ai.interactions.create` with two function tools: `recall_hindsight_memory` and `search_operational_runbooks`.
3. Tool results executed against the caller's isolated org/bank and passed back for structured JSON synthesis (`classification`, `hypotheses`, `recommendations`, `memoryReasoningNote`).
4. Fallback synthesis runs if Turn 1 responds with prose instead of tool calls/JSON.
5. Output post-processing redacts any echoed secrets and strips destructive commands (`sanitizeDiagnosticCommands`).
6. Recommendations are stored with `approvalStatus: 'pending_approval'` awaiting human action.

---

## 7. WebSocket Communication (`/ws/incidents`)

- Ticket endpoint: `POST /api/ws/ticket` (`requireAuth`, `wsTicketLimiter` 30 req/min) issues a 32-byte random single-use ticket (SHA-256 hashed in `src/lib/wsTickets.ts`, 30s TTL, max 2,000 active) bound to `{ userId, organizationId, role }`.
- Server: `WebSocketServer` in `server.ts` with `maxPayload: 16 * 1024` and `verifyClient` calling `isTrustedOrigin()`.
- Keepalive: 30s server ping/pong terminating unresponsive sockets.
- Flood guard: closes with code `4008` if >20 messages received in a 10s window.
- Auth: validates `?ticket=` via `wsTicketStore.consume(ticket)` (single use, replay protection), re-verifies active DB membership in `memberships`, and stores socket in `wsClientsByOrg.get(organizationId)`.
- Broadcast: `broadcastOrgEvent(organizationId, eventType, payload)` only sends to sockets belonging to that org.
- Client: `src/context/AuthContext.tsx` calls `api.createWsTicket()` on every connect/reconnect with exponential backoff and closes on logout.

---

## 8. File Upload Architecture

Two validated base64 text-upload endpoints exist (no arbitrary binary storage on disk):
- `POST /api/incidents/:id/logs/upload` — max `512 KB`, extensions `.log, .txt, .json, .csv`, MIME allowlist `text/plain, application/json, text/csv, application/octet-stream`, stores redacted content (sliced to 60,000 chars) in `incident_logs`.
- `POST /api/runbooks/upload` — max `256 KB`, extensions `.md, .txt, .json`, MIME allowlist `text/markdown, text/plain, application/json, text/x-markdown`, stores redacted content (sliced to 20,000 chars) in `runbooks` + `runbook_versions`.

Both invoke `validateTextUpload()` (`src/lib/security.ts`), log to `audit_logs`, and reject traversal, null bytes, binary magic headers, shebangs, and inline `<script>` tags.

---

## 9. Deployment Architecture

- Build: `npm run build` outputs frontend bundle to `dist/` (Vite plugin `copy-unbundled-src-assets` copies `src/assets` into `dist/src/assets`).
- Start: `NODE_ENV=production npm start` runs `tsx server.ts` serving `/api/*`, `/ws/incidents`, and static `dist/`.
- Containerization: Multi-stage `Dockerfile` (`oven/bun:1.2-alpine` frozen deps → `node:22-alpine` build → non-root `node:22-alpine` runtime with `/api/health` healthcheck) + `.dockerignore`.
- Compose: `docker-compose.yml` defines `postgres:16-alpine` and `app`. The previously unused `redis:7-alpine` service was removed because no runtime code uses Redis.
- CI: `.github/workflows/ci.yml` installs via `bun install --frozen-lockfile`, runs typecheck and unit/security tests, and executes migration plus PostgreSQL integration tests against separate disposable PostgreSQL 18 services. Test jobs use dedicated loopback-only `*_TEST` configuration, never application `SQL_*` secrets.
