import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  hindsightMemories,
  hindsightRetrievals,
  incidentEvents,
  incidentLogs,
  incidents,
  remediationRecommendations,
  resolutionAttempts,
  rootCauseHypotheses,
  runbooks,
} from '../db/schema.ts';
import { runAgentInvestigation } from './gemini.ts';
import { recallMemories, reflectOnMemories, retainMemory, ensureDemoBankProvisioned } from './hindsight.ts';

// Concurrency control for demo interactions
const demoExecutionLocks = new Map<string, Promise<any>>();

function getDemoLockKey(organizationId: number, step: number): string {
  return `demo-${organizationId}-step-${step}`;
}

/**
 * Execute a demo step with concurrency control and idempotency.
 * Returns the result or throws if already executing.
 */
async function executeWithDemoLock<T>(
  organizationId: number,
  step: number,
  fn: () => Promise<T>
): Promise<T> {
  const key = getDemoLockKey(organizationId, step);
  const existing = demoExecutionLocks.get(key);
  if (existing) {
    // Return the existing promise - caller will wait for it
    return existing as Promise<T>;
  }
  const promise = fn().finally(() => {
    demoExecutionLocks.delete(key);
  }) as Promise<T>;
  demoExecutionLocks.set(key, promise);
  return promise;
}

export const DEMO_INTERACTIONS = [
  {
    step: 1,
    label: 'Interaction 1: Cold-Start DB Connection Failure',
    summary:
      'Submit the first database pool exhaustion incident with zero historical memory in the demo Hindsight bank.',
    incidentTitle: 'Payments API PostgreSQL Connection Timeout',
    description:
      'Payments API is intermittently throwing connection acquisition timeouts against postgres-primary during peak checkout.',
    logs: `2026-12-18T08:01:04Z ERROR payments-api/pg-pool: Timeout acquiring connection from pool after 5000ms\n2026-12-18T08:01:06Z ERROR payments-api/handler: Request /v2/charge failed 504`,
    services: ['payments-api', 'postgres-primary'],
  },
  {
    step: 2,
    label: 'Interaction 2: Related DB Failure Recalls Interaction 1',
    summary:
      'Submit a second database failure on checkout-worker. Hindsight recalls Interaction 1 even before a resolution is stored.',
    incidentTitle: 'Checkout Worker Database Pool Exhaustion',
    description:
      'Checkout worker pods failing to acquire database connections under moderate webhook volume.',
    logs: `2026-12-18T08:14:22Z ERROR checkout-worker/db: Pool exhausted (active=50, waiting=92) timeout 5000ms\n2026-12-18T08:14:25Z WARN postgres-primary: High count of client backends`,
    services: ['checkout-worker', 'postgres-primary'],
  },
  {
    step: 3,
    label: 'Interaction 3: Store Failed & Proven Resolutions',
    summary:
      'Record engineer feedback: restarting pods failed, while PgBouncer transaction pooling + terminating idle-in-transaction locks worked in 11m.',
    failedAttempt:
      'Rolling restart of application pods (failed — new pods immediately saturated all 50 slots within 4 minutes).',
    workedResolution:
      'Terminated idle-in-transaction sessions > 60s and switched pool endpoint to PgBouncer transaction mode (max_client_conn=800, idle_in_transaction_session_timeout=30s). Recovered in 11 minutes.',
    recoveryMinutes: 11,
  },
  {
    step: 4,
    label: 'Interaction 4: Similar Failure Adapts Recommendations',
    summary:
      'Submit a third related failure with lock contention telemetry. Agent recalls Interactions 1–3, warns against pod restarts, and adapts remediation.',
    incidentTitle: 'Orders Service Idle-in-Transaction Pool Saturation',
    description:
      'Orders API reporting 503 responses and slow query queues with multiple idle-in-transaction locks holding database slots.',
    logs: `2026-12-18T09:02:10Z ERROR orders-api/pg: connection pool wait queue exceeded 120 waiters\n2026-12-18T09:02:11Z WARN postgres-primary: 38 sessions stuck in idle in transaction > 90s`,
    services: ['payments-api', 'postgres-primary'],
  },
  {
    step: 5,
    label: 'Interaction 5: High-Confidence Evidence-Backed Intelligence',
    summary:
      'Submit SQLSTATE 53300 failure and invoke Hindsight reflect. Agent delivers high-confidence, evidence-cited remediation backed by prior outcomes.',
    incidentTitle: 'Billing Gateway SQLSTATE 53300 Connection Slots Reserved',
    description:
      'Billing webhooks failing with SQLSTATE 53300 remaining connection slots reserved for non-replication superuser connections.',
    logs: `2026-12-18T10:15:40Z CRITICAL billing-gateway/db: SQLSTATE 53300 remaining connection slots are reserved for non-replication superuser connections\n2026-12-18T10:15:42Z ERROR billing-gateway: p99 latency > 6.2s, 42% checkout failures`,
    services: ['payments-api', 'postgres-primary'],
  },
];

export async function getDemoSandboxState(organizationId: number) {
  const demoIncidents = await db
    .select()
    .from(incidents)
    .where(and(eq(incidents.organizationId, organizationId), eq(incidents.isDemo, true)))
    .orderBy(asc(incidents.demoScenarioStep), asc(incidents.createdAt));

  const demoMemories = await db
    .select()
    .from(hindsightMemories)
    .where(
      and(
        eq(hindsightMemories.organizationId, organizationId),
        eq(hindsightMemories.isDemo, true),
      ),
    )
    .orderBy(asc(hindsightMemories.createdAt));

  const demoRetrievals = await db
    .select()
    .from(hindsightRetrievals)
    .where(
      and(
        eq(hindsightRetrievals.organizationId, organizationId),
        eq(hindsightRetrievals.isDemo, true),
      ),
    )
    .orderBy(asc(hindsightRetrievals.createdAt));

  const enrichedIncidents = await Promise.all(
    demoIncidents.map(async (inc) => {
      const hyps = await db
        .select()
        .from(rootCauseHypotheses)
        .where(eq(rootCauseHypotheses.incidentId, inc.id))
        .orderBy(asc(rootCauseHypotheses.rank));
      const recs = await db
        .select()
        .from(remediationRecommendations)
        .where(eq(remediationRecommendations.incidentId, inc.id))
        .orderBy(desc(remediationRecommendations.confidence));
      const attempts = await db
        .select()
        .from(resolutionAttempts)
        .where(eq(resolutionAttempts.incidentId, inc.id));
      return {
        ...inc,
        hypotheses: hyps,
        recommendations: recs,
        resolutionAttempts: attempts,
      };
    }),
  );

  const completedSteps = new Set<number>();
  for (const inc of demoIncidents) {
    if (inc.demoScenarioStep) completedSteps.add(inc.demoScenarioStep);
  }
  if (
    demoMemories.some((m) => m.memoryType === 'resolution' && m.outcome === 'worked')
  ) {
    completedSteps.add(3);
  }

  return {
    interactions: DEMO_INTERACTIONS,
    completedSteps: Array.from(completedSteps).sort((a, b) => a - b),
    incidents: enrichedIncidents,
    memories: demoMemories.map((m) => ({
      ...m,
      embeddingJson: undefined,
    })),
    retrievals: demoRetrievals,
  };
}

export async function executeDemoInteractionStep(params: {
  organizationId: number;
  bankId: string;
  userId: number;
  actorEmail: string;
  step: number;
}) {
  const { organizationId, bankId, userId, actorEmail, step } = params;

  // Concurrency control: prevent concurrent execution of same step
  return executeWithDemoLock(organizationId, step, async () => {
    // Ensure demo bank is provisioned before any demo operations
    const demoBankId = await ensureDemoBankProvisioned(organizationId, bankId);

    if (step === 3) {
    // Store failed + worked resolutions on the latest demo incident
    const existingDemoIncidents = await db
      .select()
      .from(incidents)
      .where(and(eq(incidents.organizationId, organizationId), eq(incidents.isDemo, true)))
      .orderBy(desc(incidents.createdAt));

    const targetIncident = existingDemoIncidents[0];
    if (!targetIncident) {
      throw new Error('Run Interaction 1 or 2 before recording a resolution in Interaction 3.');
    }

    const spec = DEMO_INTERACTIONS[2];

    await db.insert(resolutionAttempts).values([
      {
        organizationId,
        incidentId: targetIncident.id,
        userId,
        actionTaken: spec.failedAttempt!,
        outcome: 'failed',
        recoveryMinutes: 4,
        sideEffects: 'Pool re-saturated within 4 minutes after restart.',
        preventiveMeasures: 'Do not restart stateless app pods during DB slot exhaustion.',
      },
      {
        organizationId,
        incidentId: targetIncident.id,
        userId,
        actionTaken: spec.workedResolution!,
        outcome: 'worked',
        recoveryMinutes: spec.recoveryMinutes!,
        sideEffects: 'None observed',
        preventiveMeasures: 'Enforce idle_in_transaction_session_timeout = 30s and PgBouncer transaction mode.',
      },
    ]);

    await db
      .update(incidents)
      .set({
        status: 'resolved',
        resolvedAt: new Date(),
        recoveryMinutes: spec.recoveryMinutes!,
        finalOutcome: spec.workedResolution!,
        updatedAt: new Date(),
      })
      .where(eq(incidents.id, targetIncident.id));

    const existingDemoMemories = await db
      .select()
      .from(hindsightMemories)
      .where(and(eq(hindsightMemories.organizationId, organizationId), eq(hindsightMemories.isDemo, true)))
      .orderBy(desc(hindsightMemories.createdAt));

    const latestIncMemory = existingDemoMemories[0];

    const failedRetain = await retainMemory({
      organizationId,
      bankId: demoBankId,
      memoryType: 'resolution',
      sourceIncidentId: targetIncident.id,
      title: `FAILED FIX (${targetIncident.incidentKey}): Rolling App Pod Restart`,
      content: `${spec.failedAttempt} Error signature: ${targetIncident.errorSignature}`,
      outcome: 'failed',
      confidence: 92,
      isDemo: true,
      linkToMemoryIds: latestIncMemory
        ? [{ targetId: latestIncMemory.id, relationType: 'failed_on', weight: 90 }]
        : [],
    });

    const workedRetain = await retainMemory({
      organizationId,
      bankId: demoBankId,
      memoryType: 'resolution',
      sourceIncidentId: targetIncident.id,
      title: `PROVEN FIX (${targetIncident.incidentKey}): PgBouncer Transaction Pooling + Terminate Idle Locks`,
      content: `${spec.workedResolution} Applies to PostgreSQL connection pool timeouts and SQLSTATE 53300.`,
      outcome: 'worked',
      confidence: 96,
      isDemo: true,
      linkToMemoryIds: [
        ...(latestIncMemory
          ? [{ targetId: latestIncMemory.id, relationType: 'resolved_by', weight: 96 }]
          : []),
        { targetId: failedRetain.memory.id, relationType: 'prevents', weight: 90 },
      ],
    });

    await db.insert(incidentEvents).values({
      organizationId,
      incidentId: targetIncident.id,
      actorUserId: userId,
      actorName: actorEmail,
      eventType: 'memory_retained',
      summary: `Stored failed attempt (#${failedRetain.memory.id}) and proven resolution (#${workedRetain.memory.id}) in Hindsight.`,
    });

    return {
      step,
      retainedMemories: [failedRetain, workedRetain],
      state: await getDemoSandboxState(organizationId),
    };
  }

  const spec = DEMO_INTERACTIONS.find((item) => item.step === step);
  if (!spec || !spec.incidentTitle) {
    throw new Error(`Invalid demo interaction step: ${step}`);
  }

  const incKey = `DEMO-${step}`;
  const existingKey = await db
    .select()
    .from(incidents)
    .where(and(eq(incidents.organizationId, organizationId), eq(incidents.incidentKey, incKey)))
    .limit(1);

  if (existingKey.length > 0) {
    return {
      step,
      alreadyExecuted: true,
      state: await getDemoSandboxState(organizationId),
    };
  }

  const [createdIncident] = await db
    .insert(incidents)
    .values({
      organizationId,
      incidentKey: incKey,
      title: spec.incidentTitle,
      description: spec.description!,
      severity: step >= 4 ? 'critical' : 'high',
      status: 'investigating',
      category: 'database-connectivity',
      errorSignature: step === 5 ? 'SQLSTATE_53300_SLOTS_RESERVED' : 'PG_POOL_TIMEOUT_5000MS',
      affectedServicesJson: spec.services!,
      reporterUserId: userId,
      assigneeUserId: userId,
      isDemo: true,
      demoScenarioStep: step,
    })
    .returning();

  await db.insert(incidentLogs).values({
    organizationId,
    incidentId: createdIncident.id,
    source: 'demo-simulator',
    logLevel: 'ERROR',
    rawContent: spec.logs!,
    parsedSignature: createdIncident.errorSignature,
  });

  // Recall from Hindsight demo bank BEFORE retaining this new incident
  let lastRecalledMemories: Awaited<ReturnType<typeof recallMemories>>['memories'] = [];

  const analysis = await runAgentInvestigation({
    title: createdIncident.title,
    description: createdIncident.description,
    logsText: spec.logs!,
    serviceNames: spec.services!,
    recallToolFn: async (query) => {
      const res = await recallMemories({
        organizationId,
        bankId: demoBankId,
        query: `${query} ${createdIncident.title} ${spec.logs}`,
        incidentId: createdIncident.id,
        limit: 6,
        isDemo: true,
        recordTrace: true,
      });
      lastRecalledMemories = res.memories;
      return res.memories;
    },
    runbookToolFn: async () => {
      const allRunbooks = await db
        .select()
        .from(runbooks)
        .where(eq(runbooks.organizationId, organizationId))
        .limit(3);
      return allRunbooks.map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        summary: r.summary,
        effectivenessScore: r.effectivenessScore,
      }));
    },
  });

  // Ensure a retrieval trace is logged even if model skipped calling recall tool
  if (lastRecalledMemories.length === 0) {
    const directRecall = await recallMemories({
      organizationId,
      bankId: demoBankId,
      query: `${createdIncident.title} ${createdIncident.description} ${spec.logs}`,
      incidentId: createdIncident.id,
      limit: 6,
      isDemo: true,
      recordTrace: true,
    });
    lastRecalledMemories = directRecall.memories;
  }

  for (const h of analysis.hypotheses) {
    await db.insert(rootCauseHypotheses).values({
      organizationId,
      incidentId: createdIncident.id,
      rank: h.rank,
      title: h.title,
      explanation: h.explanation,
      uncertaintyNote: h.uncertaintyNote,
      confidence: Math.max(10, Math.min(99, h.confidence)),
      supportingEvidenceJson: h.supportingEvidence,
      supportingMemoryIdsJson: h.supportingMemoryIds,
    });
  }

  for (const rec of analysis.recommendations) {
    await db.insert(remediationRecommendations).values({
      organizationId,
      incidentId: createdIncident.id,
      title: rec.title,
      summary: rec.summary,
      stepsJson: rec.steps,
      diagnosticCommandsJson: rec.diagnosticCommands,
      expectedResult: rec.expectedResult,
      riskLevel: rec.riskLevel,
      confidence: Math.max(10, Math.min(99, rec.confidence)),
      rollbackInstructions: rec.rollbackInstructions,
      supportingIncidentIdsJson: rec.supportingIncidentIds,
      supportingMemoryIdsJson: rec.supportingMemoryIds,
    });
  }

  let reflectionOutput = null;
  if (step === 5) {
    reflectionOutput = await reflectOnMemories({
      organizationId,
      bankId: demoBankId,
      query: `${createdIncident.title} ${spec.logs}`,
      incidentId: createdIncident.id,
      isDemo: true,
    });
  }

  // Retain this incident observation into Hindsight demo bank so the NEXT interaction can recall it
  await retainMemory({
    organizationId,
    bankId: demoBankId,
    memoryType: 'incident',
    sourceIncidentId: createdIncident.id,
    title: `${incKey}: ${createdIncident.title}`,
    content: `${createdIncident.description}\nSignature: ${analysis.classification.errorSignature}\nLogs: ${spec.logs}`,
    structuredData: {
      services: spec.services,
      severity: analysis.classification.severity,
    },
    outcome: 'neutral',
    confidence: 78,
    isDemo: true,
    linkToMemoryIds: lastRecalledMemories.slice(0, 2).map((m) => ({
      targetId: m.memoryId,
      relationType: 'similar_pattern',
      weight: m.similarityScore,
    })),
  });

  await db.insert(incidentEvents).values({
    organizationId,
    incidentId: createdIncident.id,
    actorUserId: userId,
    actorName: 'Incident Intelligence AI',
    eventType: 'hypothesis_generated',
    summary: `Recalled ${lastRecalledMemories.length} historical Hindsight memories. ${analysis.memoryReasoningNote}`,
  });

  return {
    step,
    recalledCount: lastRecalledMemories.length,
    recalledMemories: lastRecalledMemories,
    analysis,
    reflection: reflectionOutput,
    state: await getDemoSandboxState(organizationId),
  };
});
}
