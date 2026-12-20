# Incident Intelligence AI — Render deployment

This project already contains its PostgreSQL implementation: Drizzle schema, PostgreSQL connection pool, and 21 application tables. The uploaded project archive did **not** include a hosted database instance. This Render Blueprint provisions a new Render Postgres database and deploys the existing Express + React application from the existing GitHub `main` branch.

## Included configuration

- `render.yaml` — creates a Singapore-region Docker web service and a PostgreSQL 18 database.
- The web service uses the repository's existing `Dockerfile`.
- Database connection variables are wired from the managed Postgres resource; no database password is hardcoded.
- `GEMINI_API_KEY` is requested as a secret during initial Blueprint creation.
- A one-time `initialDeployHook` runs Drizzle Kit to create the schema on the new empty database.
- `APP_URL` and `CORS_ALLOWED_ORIGINS` use Render's runtime external URL via service references.

## Before deployment

1. Do **not** upload the original ZIP to another hosting provider. It included `.env` and `.env.local` files. This package deliberately excludes them.
2. Treat any real Gemini key, Hindsight key, and database credentials that were present in the uploaded `.env.local` as exposed. Rotate active keys/passwords in their respective provider dashboards before using them again. Do not paste secrets into chat or commit them to GitHub.
3. Add `render.yaml` to the root of the existing repository `nikilpaul03-sketch/Incident`, preserving the existing `.git`, `.env`, and `.env.local` on your computer. Commit and push the new file to `main` using a normal fast-forward push. Do not replace the repository or force-push.

## Deploy

1. Open https://dashboard.render.com/blueprints and sign in with GitHub.
2. Create a new Blueprint and select the existing private repository `nikilpaul03-sketch/Incident` on branch `main`.
3. Review the proposed resources before applying. The Blueprint creates:
   - Web service: `incident-intelligence-ai-app` (free preview plan)
   - PostgreSQL 18 database: `incident-intelligence-ai-db` (free preview plan)
4. Enter a **newly rotated** `GEMINI_API_KEY` when Render prompts for it. Do not use a key that was included in the uploaded ZIP.
5. Apply the Blueprint. Wait for the web service deployment and the initial Drizzle schema-push hook to complete. The hook targets only the new Render database created by this Blueprint.
6. After the service URL exists, open Firebase Console → Authentication → Settings → Authorized domains and add the new `*.onrender.com` hostname. Keep `localhost` for local development.
7. If using external Hindsight Cloud, add fresh `HINDSIGHT_BASE_URL` and `HINDSIGHT_API_KEY` values in the Render service's Environment settings, then redeploy. If these are omitted, the app's PostgreSQL + Gemini vector fallback is used; report the memory backend accurately in the demo.
8. Open `https://YOUR-RENDER-HOST/api/health?deep=1`. Confirm `databaseConnected: true` and `geminiConfigured: true`. Confirm external Hindsight reachability only if you configured it.
9. Test Google sign-in, create an incident, run an investigation, approve a recommendation, record a resolution, verify memory retain/recall/reflect, and run all five demo interactions.

## Free-plan limitations and cost

This Blueprint deliberately selects free plans to avoid silently opting you into a paid service. Render's free web service spins down after 15 minutes without traffic; the next request can take about one minute to wake. Its free Postgres database expires after 30 days and is deleted after a further 14-day grace period unless upgraded. Free Postgres has no backups. These limitations make the free plan suitable for a short evaluation/demo, not durable production hosting.

Before relying on the app beyond the evaluation period, upgrade the database to a paid Render Postgres plan and the web service to a paid plan. Render's published pricing currently lists the smallest paid Postgres plan at $6/month and the smallest paid web service at $7/month; verify the current dashboard total, tax and billing terms before approving.

## Important safeguards

- Do not run `drizzle-kit push` against an existing production database without a backup and schema review. This Blueprint's hook is intended only for the newly provisioned blank Render database.
- Do not copy `.env` or `.env.local` into the Render repository or build context.
- Do not use the original AI Studio deployment URL as the Render app URL; the two deployments are separate.
- Render only deploys after the repository is connected and the Blueprint is applied in your own Render account. This config pack does not create cloud resources by itself.
