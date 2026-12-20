# Integrations — Incident Intelligence AI

Documents the verified external and persistence integrations across the repository.

---

## 1. Firebase Authentication & Firebase Admin

- **Client SDK (`src/lib/firebase.ts`, `src/lib/authController.ts`, `src/context/AuthContext.tsx`):**
  - Package: `firebase ^13.5.1`.
  - Config source: local `firebase-applet-config.json`, created from the placeholder-only `firebase-applet-config.example.json` template. The ZIP omits the actual config and includes no Firebase API key.
  - Uses `GoogleAuthProvider` with `prompt: 'select_account'`.
  - Singleton `AuthController` enforces an in-flight mutex (preventing `auth/cancelled-popup-request`), sets `browserLocalPersistence`, uses `signInWithRedirect` + `getRedirectResult()` on mobile/embedded browsers, and `signInWithPopup` on desktop with clear error mapping.
  - `authFetch()` injects `Authorization: Bearer <token>` and refreshes the token once on `401`.
- **Admin SDK (`src/lib/firebase-admin.ts`, `src/middleware/auth.ts`):**
  - Package: `firebase-admin ^14.7.0`.
  - Initializes with `projectId: firebaseConfig.projectId`.
  - Calls `adminAuth.verifyIdToken(token)` on every protected API request and WebSocket connection.
- **Operational requirement:** Add production, staging, and `localhost` hostnames to **Firebase Console → Authentication → Settings → Authorized domains**.

---

## 2. Gemini AI (`src/services/gemini.ts`)

- Package: `@google/genai ^2.4.0`.
- Auth: Server-side only via `process.env.GEMINI_API_KEY` (placeholder `'MY_GEMINI_API_KEY'` is treated as unconfigured by `isGeminiConfigured()`).
- Models used in code (single canonical source: `src/lib/aiConfig.ts`):
  - `DEFAULT_AI_MODEL = 'gemini-3.5-flash-lite'` (`SUPPORTED_AI_MODELS = ['gemini-3.5-flash-lite']`), validated via `resolveAiModel()`.
  - `EMBEDDING_MODEL = 'gemini-embedding-2'` via `ai.models.embedContent(...)`.
  - `organizations.aiModel` in `src/db/schema.ts`, `src/services/bootstrap.ts`, and `PATCH /api/settings` all reference `src/lib/aiConfig.ts` (arbitrary/unsupported model IDs are rejected in strict mode and fall back to `DEFAULT_AI_MODEL` on read).
- Hardening across **all** Gemini calls (`generateEmbedding`, `runAgentInvestigation`, `analyzeRawLogsWithGemini`, `reflectWithGemini`, `generatePostmortemWithGemini`, `investigatorChatWithGemini`):
  - `assertGeminiAvailable()` (config + circuit breaker check).
  - Request timeouts (`35s` generation, `12s` embeddings) via `withTimeout()`.
  - `withBoundedRetry()` retrying only transient network/timeout/429/5xx errors.
  - `wrapUntrustedTelemetry()` on all untrusted inputs (no double-wrapping) + `redactSensitiveText()`.
  - Strict Zod schema validation for structured JSON outputs (`parseValidatedJson()`).
  - Tool-call allowlist (`recall_hindsight_memory`, `search_operational_runbooks`) in `runAgentInvestigation()`.
- Circuit breaker: `ExternalCircuitBreaker('gemini', { failureThreshold: 4, cooldownMs: 25_000 })`.

---

## 3. Hindsight Memory Engine (`src/services/hindsight.ts`)

### Three Operations: RETAIN / RECALL / REFLECT
1. **`retainMemory()` (RETAIN):**
   - Redacts title & content via `redactSensitiveText()`.
   - Computes SHA-256 `contentHash` of `${memoryType}:${safeTitle}:${safeContent}:${outcome ?? 'neutral'}` for per-organization deduplication (`hindsight_memories_org_hash_idx`).
   - Generates Gemini embedding vector (`gemini-embedding-2`, best-effort non-fatal warning on failure).
   - If external Hindsight is configured & circuit breaker is closed, sends `POST /v1/default/banks/{bankId}/memories` with `async: false` and 10s timeout. Captures `operation_id` / `id` into `externalMemoryId` only when the API confirms success.
   - Always stores the record and optional `hindsight_memory_edges` in PostgreSQL with accurate `storageBackend`: `'hindsight_cloud'` on confirmed external sync, `'postgres_gemini_vector'` otherwise.
   - Deduplicated rows return `deduplicated: true` and reflect the original row's `storageBackend` honestly.
2. **`recallMemories()` (RECALL):**
   - If external Hindsight is configured & circuit breaker is closed, sends `POST /v1/default/banks/{bankId}/memories/recall` (`max_tokens: 2048`, 8s timeout).
   - Queries up to 120 most recent org-scoped & `isDemo`-scoped rows from PostgreSQL `hindsight_memories`, scoring with hybrid similarity (`0.72 * cosineSimilarity + 0.28 * lexicalOverlap`, or lexical-only when embeddings are absent), filtering threshold `>= 18%`.
   - Sets `storageBackend`:
     - `'hindsight_cloud'` — external call succeeded **and** returned `>= 1` external result
     - `'hindsight_cloud_empty'` — external call succeeded with 0 external results
     - `'postgres_gemini_vector'` — external Hindsight unconfigured, circuit open, or failed
   - Records retrieval trace in `hindsight_retrievals` (unless `recordTrace: false`) with latency, top score, recalled IDs, and honest summary string.
3. **`reflectOnMemories()` (REFLECT):**
   - Calls `recallMemories(..., limit: 8)`.
   - If external Hindsight is configured & circuit breaker is closed, calls `POST /v1/default/banks/{bankId}/reflect` (12s timeout).
   - If local recalled memories exist, runs `reflectWithGemini()`; otherwise uses external `/reflect` text if returned; otherwise returns an honest empty-bank guidance object.

### Connectivity & Safety
- `checkHindsightConnectivity(bankId)` calls `GET /health` and (when `bankId !== 'healthcheck'`) `GET /v1/default/banks/{bankId}/stats`.
- SSRF protection (`validateHindsightUrl`): permits only `http:` / `https:` and blocks `169.254.169.254` and `metadata.google.internal`.
- Circuit breaker: `ExternalCircuitBreaker('hindsight_cloud', { failureThreshold: 4, cooldownMs: 30_000 })`.
- Tenant isolation: Every organization has a unique `organizations.hindsightBankId` (`bank-org-{id}-{uidPrefix}`). All external URLs and SQL queries scope to that bank and `organizationId`.
- **Critical honesty invariant:** Never report `postgres_gemini_vector` fallback as a successful external Hindsight Cloud operation. Never fabricate `externalMemoryId` values.

---

## 4. PostgreSQL & Drizzle ORM

- Packages: `pg ^8.23.1`, `drizzle-orm ^0.45.4`, `drizzle-kit ^0.31.11`.
- Runtime pool (`src/db/index.ts`): uses `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `max: 10`, `connectionTimeoutMillis: 15000`, singleton cached on `global._postgresPool`.
- Drizzle CLI (`src/db/drizzle.config.ts`): requires `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`; `schema: './src/db/schema.ts'`, `out: './drizzle'`, `ssl: false`.
- Schema: 21 normalized tables (see [ARCHITECTURE.md](ARCHITECTURE.md)).
- Health probe: `GET /api/health?deep=1` executes `SELECT 1` and reports connectivity status without returning database configuration, raw errors, or Hindsight response details. Safe SQLSTATE diagnostics are server-log-only in development.

---

## 5. Reserved / Unused Configuration

- `GROQ_API_KEY` is not referenced by runtime code and is not included in the environment template.
- Redis is not installed in `package.json` or used in runtime code; it is mentioned only in seeded runbook content.
