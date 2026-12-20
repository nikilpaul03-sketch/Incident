import assert from 'node:assert/strict';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  hindsightMemories,
  incidentLogs,
  incidents,
  memberships,
  organizations,
  runbooks,
  users,
} from '../src/db/schema.ts';
import {
  analyzeRawLogsWithGemini,
  generatePostmortemWithGemini,
  isGeminiConfigured,
  runAgentInvestigation,
} from '../src/services/gemini.ts';
import {
  recallMemories,
  reflectOnMemories,
  retainMemory,
} from '../src/services/hindsight.ts';

const runPostgresIntegrationTests =
  process.env['RUN_POSTGRES_INTEGRATION_TESTS'] === 'true';

if (runPostgresIntegrationTests && process.env.NODE_ENV !== 'test') {
  throw new Error('PostgreSQL integration tests require NODE_ENV=test.');
}

test('Local PostgreSQL integration connectivity and schema check', {
  skip: !runPostgresIntegrationTests,
}, async () => {
  const res = await db.execute(sql`SELECT 1 AS ok`);
  assert.ok(res.rows.length > 0, 'Expected SELECT 1 to return a row');
});

test(
  'Incident lifecycle, memory retain/recall/reflect, and tenant isolation',
  { skip: !runPostgresIntegrationTests, timeout: 60000 },
  async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    let orgAId: number | null = null;
    let orgBId: number | null = null;
    let userAId: number | null = null;
    let userBId: number | null = null;

    try {
      // 1. Create two isolated organizations to verify tenant boundaries + lifecycle
      const [orgA] = await db
        .insert(organizations)
        .values({
          name: `Audit Org A ${suffix}`,
          slug: `audit-org-a-${suffix}`,
          hindsightBankId: `bank-audit-a-${suffix}`,
        })
        .returning();
      orgAId = orgA.id;

      const [orgB] = await db
        .insert(organizations)
        .values({
          name: `Audit Org B ${suffix}`,
          slug: `audit-org-b-${suffix}`,
          hindsightBankId: `bank-audit-b-${suffix}`,
        })
        .returning();
      orgBId = orgB.id;

      const [userA] = await db
        .insert(users)
        .values({
          uid: `uid-audit-a-${suffix}`,
          email: `audit-a-${suffix}@example.com`,
          displayName: 'Audit Engineer A',
          avatarInitials: 'AA',
          role: 'admin',
        })
        .returning();
      userAId = userA.id;

      const [userB] = await db
        .insert(users)
        .values({
          uid: `uid-audit-b-${suffix}`,
          email: `audit-b-${suffix}@example.com`,
          displayName: 'Audit Engineer B',
          avatarInitials: 'AB',
          role: 'admin',
        })
        .returning();
      userBId = userB.id;

      await db.insert(memberships).values([
        { organizationId: orgA.id, userId: userA.id, role: 'admin' },
        { organizationId: orgB.id, userId: userB.id, role: 'admin' },
      ]);

      await db.insert(runbooks).values({
        organizationId: orgA.id,
        title: 'PgBouncer Transaction Pooling Runbook',
        category: 'Database',
        summary: 'Terminate idle-in-transaction locks and route via PgBouncer.',
        contentMarkdown: 'Terminate locks older than 60s and route to PgBouncer port 6432.',
        tagsJson: ['postgres', 'pgbouncer'],
        authorUserId: userA.id,
      });

      // 2. Create Incident #1 in Org A (cold start, 0 historical memories)
      const [inc1] = await db
        .insert(incidents)
        .values({
          organizationId: orgA.id,
          incidentKey: 'INC-AUDIT-1',
          title: 'Payments API PostgreSQL Pool Exhaustion SQLSTATE 53300',
          description: 'Checkout requests timing out with SQLSTATE 53300 connection slots reserved.',
          severity: 'critical',
          status: 'open',
          category: 'database-connectivity',
          errorSignature: 'SQLSTATE_53300_POOL_EXHAUSTION',
          affectedServicesJson: ['payments-api', 'postgres-primary'],
          reporterUserId: userA.id,
          assigneeUserId: userA.id,
        })
        .returning();

      const rawLogs =
        '2026-12-18T12:00:01Z ERROR payments-api/db: SQLSTATE 53300 remaining connection slots are reserved\n2026-12-18T12:00:02Z WARN postgres-primary: 42 sessions idle in transaction > 90s';

      await db.insert(incidentLogs).values({
        organizationId: orgA.id,
        incidentId: inc1.id,
        source: 'audit-test',
        logLevel: 'ERROR',
        rawContent: rawLogs,
      });

      // 3. Verify cold-start recall returns 0 memories
      const coldRecall = await recallMemories({
        organizationId: orgA.id,
        bankId: orgA.hindsightBankId,
        query: 'SQLSTATE 53300 remaining connection slots',
        incidentId: inc1.id,
      });
      assert.equal(coldRecall.memories.length, 0);

      // 4. Retain Incident + Resolution Memories for Incident #1
      const incMemory = await retainMemory({
        organizationId: orgA.id,
        bankId: orgA.hindsightBankId,
        memoryType: 'incident',
        sourceIncidentId: inc1.id,
        title: 'INC-AUDIT-1: Payments API SQLSTATE 53300 Pool Exhaustion',
        content: 'Root cause: Leaked idle-in-transaction connections saturated postgres-primary max_connections.',
        outcome: 'worked',
        confidence: 92,
      });
      assert.equal(incMemory.confirmed, true);
      assert.equal(incMemory.deduplicated, false);

      const resMemory = await retainMemory({
        organizationId: orgA.id,
        bankId: orgA.hindsightBankId,
        memoryType: 'resolution',
        sourceIncidentId: inc1.id,
        title: 'PROVEN FIX (INC-AUDIT-1): Terminate Idle Locks + Enable PgBouncer',
        content:
          'Terminating idle-in-transaction locks > 60s and routing payments-api via PgBouncer resolved SQLSTATE 53300 in 11 minutes.',
        outcome: 'worked',
        confidence: 95,
        linkToMemoryIds: [
          { targetId: incMemory.memory.id, relationType: 'resolved_by', weight: 95 },
        ],
      });
      assert.equal(resMemory.confirmed, true);
      if (!resMemory.externalSynced) {
        assert.equal(resMemory.memory.externalMemoryId, null);
        assert.equal(resMemory.storageBackend, 'postgres_gemini_vector');
      } else {
        assert.ok(
          !resMemory.memory.externalMemoryId?.startsWith('hs-'),
          'Must not emit synthetic hs- IDs',
        );
      }

      // Verify SHA-256 deduplication works for identical memory writes
      const dupCheck = await retainMemory({
        organizationId: orgA.id,
        bankId: orgA.hindsightBankId,
        memoryType: 'resolution',
        sourceIncidentId: inc1.id,
        title: 'PROVEN FIX (INC-AUDIT-1): Terminate Idle Locks + Enable PgBouncer',
        content:
          'Terminating idle-in-transaction locks > 60s and routing payments-api via PgBouncer resolved SQLSTATE 53300 in 11 minutes.',
        outcome: 'worked',
        confidence: 95,
      });
      assert.equal(dupCheck.deduplicated, true);
      assert.equal(dupCheck.memory.id, resMemory.memory.id);

      // 5. Submit similar Incident #2 and verify Hindsight recall retrieves Incident #1's resolution
      const [inc2] = await db
        .insert(incidents)
        .values({
          organizationId: orgA.id,
          incidentKey: 'INC-AUDIT-2',
          title: 'Billing Service SQLSTATE 53300 Connection Pool Exhaustion',
          description: 'Billing service failing with remaining connection slots reserved errors.',
          severity: 'critical',
          status: 'open',
          category: 'database-connectivity',
          affectedServicesJson: ['payments-api', 'postgres-primary'],
          reporterUserId: userA.id,
          assigneeUserId: userA.id,
        })
        .returning();

      const warmRecall = await recallMemories({
        organizationId: orgA.id,
        bankId: orgA.hindsightBankId,
        query: 'Billing Service SQLSTATE 53300 connection slots reserved PgBouncer',
        incidentId: inc2.id,
      });
      assert.ok(warmRecall.memories.length >= 1, 'Expected recall to retrieve retained memory');
      assert.ok(
        warmRecall.memories.some(
          (m) => m.memoryId === resMemory.memory.id || m.memoryId === incMemory.memory.id,
        ),
        'Expected Incident #1 memory to be recalled for similar Incident #2',
      );

      // 6. Verify strict tenant isolation + deletion safety across orgs and unrelated incidents
      const orgBRecall = await recallMemories({
        organizationId: orgB.id,
        bankId: orgB.hindsightBankId,
        query: 'SQLSTATE 53300 PgBouncer',
      });
      assert.equal(orgBRecall.memories.length, 0, 'Org B must not recall Org A memories');

      const [incB1] = await db
        .insert(incidents)
        .values({
          organizationId: orgB.id,
          incidentKey: 'INC-AUDIT-B1',
          title: 'Org B Unrelated Edge Timeout',
          description: 'Isolated incident in Org B to verify delete isolation.',
          severity: 'medium',
          status: 'open',
          category: 'network',
          affectedServicesJson: ['edge-ingress'],
          reporterUserId: userB.id,
          assigneeUserId: userB.id,
        })
        .returning();

      const orgBIncidentLookup = await db
        .select()
        .from(incidents)
        .where(and(eq(incidents.id, inc1.id), eq(incidents.organizationId, orgB.id)));
      assert.equal(orgBIncidentLookup.length, 0, 'Org B must not access Org A incidents');

      // Cross-tenant delete attempt targeting Org A's inc2 from Org B scope must affect 0 rows
      await db
        .delete(incidents)
        .where(and(eq(incidents.id, inc2.id), eq(incidents.organizationId, orgB.id)));
      const inc2AfterCrossDelete = await db
        .select()
        .from(incidents)
        .where(eq(incidents.id, inc2.id));
      assert.equal(inc2AfterCrossDelete.length, 1, 'Cross-tenant delete must not delete Org A incident');

      // Delete inc1 inside Org A and verify sibling inc2 + Org B incB1 remain intact
      await db
        .delete(incidents)
        .where(and(eq(incidents.id, inc1.id), eq(incidents.organizationId, orgA.id)));
      const remainingAfterDelete = await db
        .select({ id: incidents.id })
        .from(incidents)
        .where(eq(incidents.id, inc1.id));
      assert.equal(remainingAfterDelete.length, 0, 'inc1 should be deleted');
      const siblingIntact = await db
        .select({ id: incidents.id })
        .from(incidents)
        .where(eq(incidents.id, inc2.id));
      assert.equal(siblingIntact.length, 1, 'Sibling incident inc2 in Org A must remain intact');
      const orgBIntact = await db
        .select({ id: incidents.id })
        .from(incidents)
        .where(eq(incidents.id, incB1.id));
      assert.equal(orgBIntact.length, 1, 'Incident incB1 in Org B must remain intact');

      // 7. If GEMINI_API_KEY is available in this process, verify full AI Agent + Log Analysis + Reflect + Postmortem
      if (isGeminiConfigured()) {
        const logResult = await analyzeRawLogsWithGemini(rawLogs);
        assert.ok(logResult.errorSignature.length > 0);
        assert.ok(logResult.summary.length > 0);

        const investigation = await runAgentInvestigation({
          title: inc2.title,
          description: inc2.description,
          logsText: rawLogs,
          serviceNames: ['payments-api', 'postgres-primary'],
          recallToolFn: async (q) => {
            const r = await recallMemories({
              organizationId: orgA.id,
              bankId: orgA.hindsightBankId,
              query: `${q} ${inc2.title} ${rawLogs}`,
              incidentId: inc2.id,
              limit: 5,
            });
            return r.memories;
          },
          runbookToolFn: async () => {
            const docs = await db
              .select()
              .from(runbooks)
              .where(eq(runbooks.organizationId, orgA.id));
            return docs.map((d) => ({
              id: d.id,
              title: d.title,
              category: d.category,
              summary: d.summary,
              effectivenessScore: d.effectivenessScore,
            }));
          },
        });

        assert.ok(investigation.classification.errorSignature.length > 0);
        assert.ok(investigation.hypotheses.length >= 1);
        assert.ok(investigation.recommendations.length >= 1);

        const reflection = await reflectOnMemories({
          organizationId: orgA.id,
          bankId: orgA.hindsightBankId,
          query: 'SQLSTATE 53300 connection slots',
          incidentId: inc2.id,
        });
        assert.ok(reflection.reflection.reflectionSummary.length > 0);

        const postmortem = await generatePostmortemWithGemini({
          incidentTitle: inc1.title,
          description: inc1.description,
          severity: inc1.severity,
          recoveryMinutes: 11,
          events: [
            {
              actorName: userA.email,
              eventType: 'resolved',
              summary: 'Resolved via PgBouncer',
              createdAt: new Date().toISOString(),
            },
          ],
          hypotheses: [
            {
              title: 'Idle-in-transaction pool saturation',
              explanation: 'Leaked locks filled all 50 pool slots.',
              status: 'confirmed',
            },
          ],
          resolutions: [
            {
              actionTaken: 'Terminated idle locks and enabled PgBouncer',
              outcome: 'worked',
              preventiveMeasures: 'Enforce 30s idle transaction timeout',
            },
          ],
        });
        assert.ok(postmortem.summary.length > 0);
        assert.ok(postmortem.lessonsLearned.length >= 1);
      }
    } finally {
      // Clean up synthetic test records so production workspace remains pristine
      if (orgAId) {
        await db.delete(hindsightMemories).where(eq(hindsightMemories.organizationId, orgAId));
        await db.delete(organizations).where(eq(organizations.id, orgAId));
      }
      if (orgBId) {
        await db.delete(hindsightMemories).where(eq(hindsightMemories.organizationId, orgBId));
        await db.delete(organizations).where(eq(organizations.id, orgBId));
      }
      if (userAId) {
        await db.delete(users).where(eq(users.id, userAId));
      }
      if (userBId) {
        await db.delete(users).where(eq(users.id, userBId));
      }
    }
  },
);
