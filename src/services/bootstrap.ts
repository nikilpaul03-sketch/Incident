import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  hindsightMemories,
  hindsightMemoryEdges,
  hindsightRetrievals,
  incidentEvents,
  incidentLogs,
  incidents,
  integrations,
  remediationRecommendations,
  resolutionAttempts,
  rootCauseHypotheses,
  runbooks,
  runbookVersions,
  services,
} from '../db/schema.ts';
import { isExternalHindsightConfigured, retainMemory } from './hindsight.ts';
import { isGeminiConfigured } from './gemini.ts';
import { DEFAULT_AI_MODEL } from '../lib/aiConfig.ts';

const WORKSPACE_SEED_LOCK_NAMESPACE = 1_229_805_899;

export async function ensureWorkspaceSeeded(
  organizationId: number,
  userId: number,
  actorEmail: string,
  orgBankId?: string,
): Promise<void> {
  const [existingSeed] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.action, 'workspace.initialized'),
      ),
    )
    .limit(1);

  if (existingSeed) return;

  const seedResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${WORKSPACE_SEED_LOCK_NAMESPACE}, ${organizationId})`,
    );

    const [seedMarker] = await tx
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, organizationId),
          eq(auditLogs.action, 'workspace.initialized'),
        ),
      )
      .limit(1);
    if (seedMarker) return null;

    const existingServices = await tx
      .select({ id: services.id })
      .from(services)
      .where(eq(services.organizationId, organizationId))
      .limit(1);
    if (existingServices.length > 0) {
      throw new Error(
        'Workspace has seed services without an initialization marker; refusing to duplicate seed data',
      );
    }

    const seededServices = await tx
      .insert(services)
      .values([
        {
          organizationId,
          name: 'payments-api',
          slug: 'payments-api',
          tier: 'tier-0',
          ownerUserId: userId,
          healthStatus: 'degraded',
          escalationChannel: '#payments-oncall',
        },
        {
          organizationId,
          name: 'postgres-primary',
          slug: 'postgres-primary',
          tier: 'tier-0',
          ownerUserId: userId,
          healthStatus: 'healthy',
          escalationChannel: '#dba-alerts',
        },
        {
          organizationId,
          name: 'auth-gateway',
          slug: 'auth-gateway',
          tier: 'tier-1',
          ownerUserId: userId,
          healthStatus: 'healthy',
          escalationChannel: '#identity-sre',
        },
        {
          organizationId,
          name: 'checkout-worker',
          slug: 'checkout-worker',
          tier: 'tier-1',
          ownerUserId: userId,
          healthStatus: 'healthy',
          escalationChannel: '#checkout-ops',
        },
        {
          organizationId,
          name: 'edge-ingress',
          slug: 'edge-ingress',
          tier: 'tier-1',
          ownerUserId: userId,
          healthStatus: 'healthy',
          escalationChannel: '#platform-net',
        },
      ])
      .returning();

    const serviceBySlug = new Map(seededServices.map((s) => [s.slug, s]));
    const bankId = orgBankId || `bank-org-${organizationId}`;

    // Seed default integration records
    await tx.insert(integrations).values([
      {
        organizationId,
        provider: 'hindsight',
        displayName: 'Hindsight Memory Engine',
        status: isExternalHindsightConfigured() ? 'connected' : 'local_mode',
        configJson: { bankId, vectorModel: 'gemini-embedding-2' },
      },
      {
        organizationId,
        provider: 'gemini',
        displayName: 'Gemini Reasoning Engine',
        status: isGeminiConfigured() ? 'connected' : 'disconnected',
        configJson: { model: DEFAULT_AI_MODEL },
      },
    ]);

    // Seed operational runbooks
    const insertedRunbooks = await tx
      .insert(runbooks)
      .values([
        {
          organizationId,
          serviceId: serviceBySlug.get('postgres-primary')?.id ?? null,
          title: 'PgBouncer & PostgreSQL Connection Pool Exhaustion',
          category: 'Database',
          summary:
            'Diagnose and mitigate sudden FATAL: remaining connection slots are reserved errors caused by leaked idle-in-transaction connections or pool saturation.',
          contentMarkdown: `## Symptoms\n- \`FATAL: remaining connection slots are reserved for non-replication superuser connections\`\n- Elevated p99 API latency on \`payments-api\`\n\n## Safe Diagnostics (Read-Only)\n1. \`SELECT state, count(*) FROM pg_stat_activity GROUP BY state;\`\n2. \`SHOW POOLS;\` on PgBouncer admin console\n\n## Proven Remediation\n- Terminate idle-in-transaction sessions older than 120s.\n- Shift \`payments-api\` connection string to transaction-mode PgBouncer pool (\`max_client_conn = 800\`).\n- Avoid blindly restarting app pods before draining pool queues.`,
          tagsJson: ['postgres', 'pgbouncer', 'connection-pool', 'timeout'],
          effectivenessScore: 94,
          usageCount: 6,
          authorUserId: userId,
        },
        {
          organizationId,
          serviceId: serviceBySlug.get('auth-gateway')?.id ?? null,
          title: 'JWT JWKS Cache Stampede & Upstream Timeout',
          category: 'Security & Auth',
          summary:
            'Mitigate 502/401 bursts when auth-gateway JWKS key rotation triggers concurrent cold-cache fetches.',
          contentMarkdown: `## Symptoms\n- \`auth-gateway\` logs \`JWKS fetch timeout after 3000ms\`\n- Spike in 401 errors across downstream services\n\n## Safe Diagnostics\n1. Inspect \`jwks_cache_hit_ratio\` metric\n2. Verify upstream identity provider health\n\n## Proven Remediation\n- Enable stale-while-revalidate JWKS caching (TTL 3600s, grace 300s).\n- Enable single-flight coalescing on JWKS refresh.`,
          tagsJson: ['auth', 'jwks', 'cache-stampede', '502'],
          effectivenessScore: 91,
          usageCount: 4,
          authorUserId: userId,
        },
        {
          organizationId,
          serviceId: serviceBySlug.get('checkout-worker')?.id ?? null,
          title: 'Redis Queue Consumer Backpressure & Dead-Letter Replay',
          category: 'Messaging & Queues',
          summary:
            'Handle stalled Bull/Redis worker queues caused by oversized webhook payloads or downstream rate limits.',
          contentMarkdown: `## Symptoms\n- Queue depth exceeds 25,000 jobs\n- Worker OOMKills or \`ETIMEDOUT\` on stripe webhook dispatch\n\n## Proven Remediation\n- Cap worker concurrency to 16 per pod.\n- Enable exponential jitter backoff on 429 responses.\n- Replay dead-letter queue in batches of 200.`,
          tagsJson: ['redis', 'queue', 'worker', 'oom', 'backpressure'],
          effectivenessScore: 88,
          usageCount: 3,
          authorUserId: userId,
        },
      ])
      .returning();

    for (const rb of insertedRunbooks) {
      await tx.insert(runbookVersions).values({
        organizationId,
        runbookId: rb.id,
        versionNumber: 1,
        contentMarkdown: rb.contentMarkdown,
        changeSummary: 'Baseline operational runbook seeded for workspace',
        authorUserId: userId,
      });
    }

    // Seed 2 historical resolved incidents so Hindsight Memory Explorer & Analytics start with real relational data
    const now = Date.now();
    const h1Created = new Date(now - 1000 * 60 * 60 * 72);
    const h1Resolved = new Date(now - 1000 * 60 * 60 * 71.5);

    const [hist1] = await tx
      .insert(incidents)
      .values({
        organizationId,
        incidentKey: 'INC-101',
        title: 'Auth Gateway JWKS Cache Stampede After Key Rotation',
        description:
          'Following scheduled signing-key rotation, auth-gateway pods simultaneously invalidated local JWKS caches, overwhelming the upstream key endpoint and returning 401/502 errors.',
        severity: 'high',
        status: 'resolved',
        category: 'security-auth',
        errorSignature: 'ERR_JWKS_FETCH_TIMEOUT_3000MS',
        affectedServiceId: serviceBySlug.get('auth-gateway')?.id ?? null,
        affectedServicesJson: ['auth-gateway', 'edge-ingress'],
        reporterUserId: userId,
        assigneeUserId: userId,
        resolvedAt: h1Resolved,
        recoveryMinutes: 28,
        finalOutcome: 'Resolved by enabling single-flight JWKS refresh and stale-while-revalidate cache.',
        createdAt: h1Created,
        updatedAt: h1Resolved,
      })
      .returning();

    const [hist2] = await tx
      .insert(incidents)
      .values({
        organizationId,
        incidentKey: 'INC-102',
        title: 'Checkout Worker OOMKill Burst During Webhook Replay',
        description:
          'High-volume retry storm caused checkout-worker containers to exceed 2Gi memory limit while buffering unpaginated webhook payloads.',
        severity: 'medium',
        status: 'resolved',
        category: 'compute-memory',
        errorSignature: 'OOMKilled_ExitCode_137_CheckoutWorker',
        affectedServiceId: serviceBySlug.get('checkout-worker')?.id ?? null,
        affectedServicesJson: ['checkout-worker'],
        reporterUserId: userId,
        assigneeUserId: userId,
        resolvedAt: new Date(now - 1000 * 60 * 60 * 35),
        recoveryMinutes: 19,
        finalOutcome: 'Resolved by capping concurrency to 16 and streaming webhook payload bodies.',
        createdAt: new Date(now - 1000 * 60 * 60 * 36),
        updatedAt: new Date(now - 1000 * 60 * 60 * 35),
      })
      .returning();

    await tx.insert(resolutionAttempts).values([
      {
        organizationId,
        incidentId: hist1.id,
        userId,
        actionTaken: 'Restarted auth-gateway pods without cache coalescing',
        outcome: 'failed',
        recoveryMinutes: 14,
        sideEffects: 'Cold pods immediately triggered another thundering herd.',
        preventiveMeasures: 'Never restart stateless auth pods during upstream JWKS degradation.',
      },
      {
        organizationId,
        incidentId: hist1.id,
        userId,
        actionTaken: 'Enabled stale-while-revalidate JWKS cache (3600s TTL) + single-flight lock',
        outcome: 'worked',
        recoveryMinutes: 28,
        sideEffects: 'None observed',
        preventiveMeasures: 'Mandate single-flight key refresh across all identity proxies.',
      },
      {
        organizationId,
        incidentId: hist2.id,
        userId,
        actionTaken: 'Reduced worker concurrency from 64 to 16 and enabled streaming parser',
        outcome: 'worked',
        recoveryMinutes: 19,
        sideEffects: 'Temporary 40s queue drain delay',
        preventiveMeasures: 'Add payload size guardrails at edge-ingress.',
      },
    ]);

    // Active incident ready for AI investigation
    const [active1] = await tx
      .insert(incidents)
      .values({
        organizationId,
        incidentKey: 'INC-103',
        title: 'Payments API Latency Spike & Intermittent 504 Gateways',
        description:
          'Elevated p99 response times (>4.8s) on /v2/charges and intermittent 504 timeouts reported by edge-ingress following traffic surge.',
        severity: 'critical',
        status: 'open',
        category: 'database-connectivity',
        errorSignature: 'ECONNREFUSED_PGBOUNCER_WAIT_TIMEOUT',
        affectedServiceId: serviceBySlug.get('payments-api')?.id ?? null,
        affectedServicesJson: ['payments-api', 'postgres-primary'],
        reporterUserId: userId,
        assigneeUserId: userId,
        createdAt: new Date(now - 1000 * 60 * 14),
        updatedAt: new Date(now - 1000 * 60 * 14),
      })
      .returning();

    await tx.insert(incidentLogs).values([
      {
        organizationId,
        incidentId: active1.id,
        source: 'kubernetes-payments-api',
        logLevel: 'ERROR',
        rawContent: `2026-12-18T07:52:11Z ERROR payments-api/db-pool: Timeout acquiring connection from pool after 5000ms (active=50/50, waiting=143)\n2026-12-18T07:52:12Z WARN edge-ingress: upstream timed out (110: Connection timed out) while reading response header from upstream payments-api:8080\n2026-12-18T07:52:14Z ERROR payments-api/charge-handler: SQLSTATE 53300 remaining connection slots are reserved for non-replication superuser connections`,
        parsedSignature: 'SQLSTATE_53300_POOL_EXHAUSTION',
      },
    ]);

    await tx.insert(incidentEvents).values([
      {
        organizationId,
        incidentId: active1.id,
        actorUserId: userId,
        actorName: actorEmail,
        eventType: 'created',
        summary: 'Incident INC-103 opened with critical severity on payments-api & postgres-primary.',
      },
      {
        organizationId,
        incidentId: hist1.id,
        actorUserId: userId,
        actorName: actorEmail,
        eventType: 'resolved',
        summary: 'Resolved INC-101 in 28m via single-flight JWKS caching; retained to Hindsight.',
      },
    ]);

    await tx.insert(auditLogs).values({
      organizationId,
      userId,
      actorEmail,
      action: 'workspace.initialized',
      resourceType: 'organization',
      resourceId: String(organizationId),
      detailsJson: { bankId, seededServices: seededServices.length },
    });

    return {
      bankId,
      hist1Id: hist1.id,
      hist2Id: hist2.id,
    };
  });

  if (!seedResult) return;

  const { bankId, hist1Id, hist2Id } = seedResult;

  // Retain baseline memories into Hindsight (without blocking if embedding fails)
  try {
    const m1 = await retainMemory({
      organizationId,
      bankId,
      memoryType: 'incident',
      sourceIncidentId: hist1Id,
      title: 'INC-101: Auth Gateway JWKS Cache Stampede',
      content:
        'Root cause: Simultaneous cache expiration across auth-gateway pods caused thundering herd against upstream JWKS endpoint (ERR_JWKS_FETCH_TIMEOUT_3000MS).',
      outcome: 'worked',
      confidence: 92,
    });
    const m2 = await retainMemory({
      organizationId,
      bankId,
      memoryType: 'resolution',
      sourceIncidentId: hist1Id,
      title: 'INC-101 Failed Fix: Rolling Pod Restart',
      content:
        'Restarting auth-gateway pods during JWKS outage failed and worsened thundering herd load.',
      outcome: 'failed',
      confidence: 90,
      linkToMemoryIds: [{ targetId: m1.memory.id, relationType: 'failed_on', weight: 90 }],
    });
    await retainMemory({
      organizationId,
      bankId,
      memoryType: 'resolution',
      sourceIncidentId: hist1Id,
      title: 'INC-101 Proven Fix: Stale-While-Revalidate JWKS Cache',
      content:
        'Enabling stale-while-revalidate caching with single-flight key refresh recovered auth-gateway in 28 minutes with zero side effects.',
      outcome: 'worked',
      confidence: 95,
      linkToMemoryIds: [
        { targetId: m1.memory.id, relationType: 'resolved_by', weight: 95 },
        { targetId: m2.memory.id, relationType: 'prevents', weight: 88 },
      ],
    });
    await retainMemory({
      organizationId,
      bankId,
      memoryType: 'resolution',
      sourceIncidentId: hist2Id,
      title: 'INC-102 Proven Fix: Checkout Worker Concurrency Cap',
      content:
        'Capping checkout-worker concurrency to 16 and streaming webhook JSON resolved OOMKilled ExitCode 137 in 19 minutes.',
      outcome: 'worked',
      confidence: 89,
    });
  } catch (err) {
    console.warn('Non-fatal seed memory retain warning:', err);
  }
}

export async function resetDemoSandbox(
  organizationId: number,
  userId: number,
  actorEmail: string,
): Promise<void> {
  await db
    .delete(hindsightRetrievals)
    .where(
      and(
        eq(hindsightRetrievals.organizationId, organizationId),
        eq(hindsightRetrievals.isDemo, true),
      ),
    );

  // Deleting demo memories cascades edges automatically
  await db
    .delete(hindsightMemories)
    .where(
      and(
        eq(hindsightMemories.organizationId, organizationId),
        eq(hindsightMemories.isDemo, true),
      ),
    );

  await db
    .delete(incidents)
    .where(
      and(
        eq(incidents.organizationId, organizationId),
        eq(incidents.isDemo, true),
      ),
    );

  await db.insert(auditLogs).values({
    organizationId,
    userId,
    actorEmail,
    action: 'demo.sandbox_reset',
    resourceType: 'hindsight_memory',
    resourceId: `bank-org-${organizationId}-demo`,
    detailsJson: { reset: true },
  });
}
