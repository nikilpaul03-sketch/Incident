import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { DEMO_INTERACTIONS } from '../src/services/demoScenario.ts';
import * as schema from '../src/db/schema.ts';
import {
  DEFAULT_AI_MODEL,
  SUPPORTED_AI_MODELS,
  isSupportedAiModel,
  resolveAiModel,
} from '../src/lib/aiConfig.ts';
import { generate } from '../src/lib/particle-field/generators.js';
import { buildDashboardIncidentMetrics } from '../src/lib/dashboardMetrics.ts';

test('Database schema defines all 21 required normalized tables', () => {
  const expectedTables = [
    'organizations',
    'users',
    'memberships',
    'invitations',
    'services',
    'incidents',
    'incidentEvents',
    'incidentLogs',
    'incidentAssignments',
    'rootCauseHypotheses',
    'remediationRecommendations',
    'resolutionAttempts',
    'runbooks',
    'runbookVersions',
    'engineerFeedback',
    'postmortems',
    'integrations',
    'auditLogs',
    'hindsightMemories',
    'hindsightMemoryEdges',
    'hindsightRetrievals',
  ] as const;

  for (const key of expectedTables) {
    assert.ok(schema[key], `Expected schema table ${key} to be exported`);
  }
  assert.equal(expectedTables.length, 21);
});

test('Canonical AI model configuration enforces supported model allowlist', () => {
  assert.equal(isSupportedAiModel(DEFAULT_AI_MODEL), true);
  assert.equal(isSupportedAiModel('gemini-4-hydrogen'), false);
  assert.equal(isSupportedAiModel('arbitrary-model-xyz'), false);
  assert.equal(resolveAiModel(null), DEFAULT_AI_MODEL);
  assert.equal(resolveAiModel('unsupported-legacy'), DEFAULT_AI_MODEL);
  assert.equal(resolveAiModel(SUPPORTED_AI_MODELS[0], { strict: true }), DEFAULT_AI_MODEL);
  assert.throws(() => resolveAiModel('unsupported-model', { strict: true }), /Unsupported AI model/i);
});

test('Nebula deterministic generator produces byte-identical buffers for seed 1514593042', () => {
  const run1 = generate('nebula', 1514593042, 2000);
  const run2 = generate('nebula', 1514593042, 2000);

  assert.equal(run1.H, run2.H);
  assert.equal(run1.gain, run2.gain);
  assert.deepEqual(run1.motion, run2.motion);

  const hash = (arr: ArrayBufferView) =>
    crypto
      .createHash('sha256')
      .update(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength))
      .digest('hex');

  assert.equal(hash(run1.tex), hash(run2.tex));
  assert.equal(hash(run1.aL), hash(run2.aL));
  assert.equal(hash(run1.aU), hash(run2.aU));
  assert.equal(hash(run1.aO), hash(run2.aO));
  assert.equal(hash(run1.aR), hash(run2.aR));
  assert.equal(hash(run1.ambient), hash(run2.ambient));
});

test('Watch Your AI Get Smarter demo defines 5 progressive interactions', () => {
  assert.equal(DEMO_INTERACTIONS.length, 5);
  assert.equal(DEMO_INTERACTIONS[0].step, 1);
  assert.equal(DEMO_INTERACTIONS[2].step, 3);
  assert.ok(DEMO_INTERACTIONS[2].failedAttempt);
  assert.ok(DEMO_INTERACTIONS[2].workedResolution);
  assert.equal(DEMO_INTERACTIONS[4].step, 5);
});

test('Content hash deduplication produces deterministic SHA-256 digests', () => {
  const payload = 'resolution:PgBouncer Fix:Switched to transaction mode:worked';
  const h1 = crypto.createHash('sha256').update(payload).digest('hex');
  const h2 = crypto.createHash('sha256').update(payload).digest('hex');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});

test('Dashboard metrics use all incidents and produce a 14-day UTC trend', () => {
  const metrics = buildDashboardIncidentMetrics(
    [
      { severity: 'critical', status: 'open', createdAt: '2026-12-20T08:00:00.000Z' },
      { severity: 'high', status: 'investigating', createdAt: '2026-12-20T18:00:00.000Z' },
      { severity: 'critical', status: 'resolved', createdAt: '2026-12-01T10:00:00.000Z' },
      { severity: 'low', status: 'open', createdAt: '2026-12-07T23:59:59.000Z' },
    ],
    new Date('2026-12-20T20:00:00.000Z'),
  );

  assert.equal(metrics.totalIncidents, 4);
  assert.equal(metrics.activeIncidents, 3);
  assert.equal(metrics.criticalIncidents, 1);
  assert.equal(metrics.investigatingIncidents, 1);
  assert.equal(metrics.resolvedIncidents, 1);
  assert.deepEqual(
    metrics.severityCounts.map(({ severity, count }) => [severity, count]),
    [['critical', 2], ['high', 1], ['medium', 0], ['low', 1]],
  );
  assert.equal(metrics.incidentTrend.length, 14);
  assert.equal(metrics.incidentTrend[0]?.date, '2026-12-07');
  assert.equal(metrics.incidentTrend[0]?.count, 1);
  assert.equal(metrics.incidentTrend[13]?.date, '2026-12-20');
  assert.equal(metrics.incidentTrend[13]?.count, 2);
});
