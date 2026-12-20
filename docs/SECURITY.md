# Security — Incident Intelligence AI

This document defines permanent security invariants and documents the actual controls implemented in the repository.

---

## 1. Non-Negotiable Rules

- Never expose API keys, secrets, tokens, or credentials in client code, logs, or API responses.
- Never commit `.env` files (`.gitignore` excludes `.env*` except `.env.example`).
- Never hardcode credentials or disable Firebase authentication / backend token verification.
- Never weaken CORS (no wildcard `*` with credentials) or remove Helmet / CSP / `COOP: same-origin-allow-popups`.
- Never bypass RBAC or trust frontend-supplied roles or `organizationId`.
- Never mix Hindsight memory banks or WebSocket events across organizations.
- Never auto-execute AI-generated shell/SQL/kubectl commands.
- Never remove audit logging or bypass the human approval gate on remediations.
- Never replace real integrations with fake success responses.

---

## 2. Implemented Controls

### Authentication & Session Security
- **Server Verification:** `src/middleware/auth.ts` verifies Firebase ID tokens via `adminAuth.verifyIdToken(token)` on every protected route and on WebSocket connection.
- **Expired/Revoked Handling:** Returns `401` with `auth/id-token-expired` / `auth/id-token-revoked` codes; client `authFetch()` (`src/lib/firebase.ts`) retries once with forced token refresh.
- **Least-Privilege Provisioning:** New users are inserted with `users.role = 'member'` and never receive global `admin`. Invitation auto-join strictly requires `decoded.email_verified === true` and uses SHA-256 `tokenHash` lookup inside a DB transaction.
- **Popup Race Fix:** Singleton `AuthController` (`src/lib/authController.ts`) guards Google Sign-In with an in-flight mutex and invalidates stale attempts on sign-out.

### Authorization (4-Role RBAC) & Tenant Isolation
- Hierarchy in `src/lib/security.ts`: `member` (1) < `engineer` (2) < `admin` (3) < `owner` (4); unknown roles normalize to `'member'`.
- `canChangeMemberRole()` prevents `admin` from assigning or modifying `owner`/`admin` accounts, and prevents `engineer`/`member` from modifying any role.
- Server handlers scope queries by `req.workspace.organization.id` and `req.workspace.organization.hindsightBankId`.
- Soft deletes (`deletedAt`) on `incidents` and `runbooks` require `requireAdmin` and are filtered via `isNull(deletedAt)`.

### HTTP, CORS, CSP & Rate Limiting (`server.ts`)
- **Helmet:** Production CSP restricts `scriptSrc`, `styleSrc`, `fontSrc`, `imgSrc`, `connectSrc`, `frameSrc`, `objectSrc: ['none']`, `baseUri: ['self']`, keeping Firebase/Google auth domains working. Sets `crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }` and `referrerPolicy: { policy: 'strict-origin-when-cross-origin' }`.
- **CORS:** Explicit allowlist built from `APP_URL`, `CORS_ALLOWED_ORIGINS` (ignores `*`), and localhost in dev; same-host matching enforces `https:` in production. Rejects untrusted `/api` origins with `403`.
- **Rate Limits:** Per-minute `express-rate-limit` limiters (`apiLimiter` 180, `aiLimiter` 24, `memoryLimiter` 45, `uploadLimiter` 15, `incidentCreateLimiter` 30).
- **Error Handling:** Global 4-arg handler generates a random hex `requestId`, handles `413` payload-too-large and `400` malformed JSON, and hides stack traces and raw error messages in production.

### Secret Redaction & Prompt-Injection Defense (`src/lib/security.ts`)
- `redactSensitiveText()` strips PEM private keys, `Bearer` tokens, Google `AIza...` keys, `sk-/sk_/rk_/pk_/hsk_/hs_` keys, GitHub `ghp_/gho_/ghu_/ghs_/ghr_` tokens, Slack `xox...` tokens, AWS `AKIA/ASIA` keys, PostgreSQL URI passwords, and generic secret/password/token key-value pairs.
- `wrapUntrustedTelemetry()` redacts secrets, neutralizes breakout `<untrusted_data>` / `<system>` tags with `[TAG_REMOVED]`, truncates input, and wraps it in `<untrusted_data source="...">...</untrusted_data>`.
- `sanitizeDiagnosticCommands()` / `isDestructiveCommand()` drops `rm -rf`, `mkfs`, `dd if=`, `shutdown`/`reboot`/`poweroff`, `kill -9`/`pkill`/`killall`, `DROP`/`TRUNCATE`/`DELETE FROM`/`ALTER TABLE`, mutating `kubectl`/`docker`/`systemctl` commands, `chmod 777`, `chown -R`, `curl|sh`/`wget|bash`, `iptables -F`, `flushall`/`flushdb`, and `pg_terminate_backend`.

### File Upload Validation (`validateTextUpload()` in `src/lib/security.ts`)
- Rejects path traversal (`..`, `/`, `\`, `\0`).
- Strict extension and MIME allowlists + base64 syntax validation + byte-size cap (`512 KB` logs, `256 KB` runbooks).
- Rejects null bytes and binary magic prefixes (ELF, PE/EXE, ZIP/JAR, GZIP, PDF, PNG, Mach-O 32/64).
- Rejects shebang executable scripts (`#!/...`) and inline `<script>` tags (except `.json`).
- Generates safe slugged filenames suffixed with 8-char SHA-256 hash and runs `redactSensitiveText()`.

### SSRF & Resilience Controls
- `src/services/hindsight.ts` validates `HINDSIGHT_BASE_URL` protocol (`http:`/`https:`) and blocks `169.254.169.254` and `metadata.google.internal`.
- `ExternalCircuitBreaker` (`failureThreshold: 4`) protects Hindsight Cloud (`30s` cooldown) and Gemini (`25s` cooldown).
- `withBoundedRetry()` caps retries at 3 with jittered exponential backoff.
- `isSafeHttpUrl()` rejects non-HTTP(S) schemes such as `javascript:` and `data:`.

### WebSocket Hardening (`server.ts`, `src/lib/wsTickets.ts`)
- **Single-use authenticated tickets:** Client calls `POST /api/ws/ticket` (Bearer Firebase token, `wsTicketLimiter`: 30 req/min) → server stores only the SHA-256 hash of a 32-byte random ticket with `30s` TTL and max `2,000` active entries, bound to `{ userId, organizationId, role }`. Raw Firebase ID tokens are **no longer sent in URLs**.
- On upgrade to `/ws/incidents?ticket=...`, `wsTicketStore.consume(ticket)` immediately invalidates the ticket (replay protection), rejects invalid/expired/replayed tickets with `4001`, and re-verifies active DB membership (`4003` if removed).
- `verifyClient` validates origin via `isTrustedOrigin()`.
- `maxPayload: 16 * 1024` (16 KB), per-connection rate limit (20 msgs / 10s → close `4008`), 30s server ping/pong keepalive.
- Strictly isolates broadcasts to `wsClientsByOrg.get(organizationId)`.
- *Scaling note:* In-memory `WsTicketStore` is appropriate for single-container Express deployment; horizontal multi-replica deployments should back tickets with a shared store (e.g., PostgreSQL or Redis).

### Audit Logging & Human Approval Gate
- `writeAuditLog()` inserts into `audit_logs` on key mutations (log uploads, runbook uploads, invitation acceptance, recommendation approval/rejection, incident mutations, role changes).
- AI remediation recommendations default to `approvalStatus: 'pending_approval'` and require an authenticated `engineer`+ call to `POST /api/ai/recommendations/:recId/approve`.

---

## 3. Known Gaps, Trade-Offs & Pending Verification

- **Dependency advisory (verified via npm registry):** `drizzle-kit@0.31.11` is the latest release on npm and still depends on `@esbuild-kit/esm-loader -> @esbuild-kit/core-utils -> esbuild@0.18.20`. Confirmed **dev/CLI-only** (`drizzle-kit` is imported only in `src/db/drizzle.config.ts`). Do not suppress with unsafe overrides; runtime Express uses `tsx` → `esbuild@0.28.2`.
- **Single-process WS ticket store:** Works for single-instance Express; migrate `WsTicketStore` to shared storage before running multiple backend replicas.
- **Client Firebase config:** the application reads `firebase-applet-config.json` from the repository root. The ZIP includes only `firebase-applet-config.example.json` with placeholders; copy it to the expected filename and configure it locally. Never place private service-account JSON keys in this file or repository.
- **Environment-dependent verification:** Live Firebase, Gemini, PostgreSQL, Hindsight, and WebGL behavior must be checked in the target environment; a health response alone does not verify each integration.
