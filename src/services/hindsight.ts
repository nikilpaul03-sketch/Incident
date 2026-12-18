import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  hindsightMemories,
  hindsightMemoryEdges,
  hindsightRetrievals,
} from '../db/schema.ts';
import {
  generateEmbedding,
  reflectWithGemini,
  type RecalledMemoryContext,
} from './gemini.ts';
import {
  ExternalCircuitBreaker,
  redactSensitiveText,
} from '../lib/security.ts';

const hindsightBreaker = new ExternalCircuitBreaker('hindsight_cloud', {
  failureThreshold: 4,
  cooldownMs: 30_000,
});

// Demo bank provisioning cache to avoid repeated provisioning attempts
const provisionedDemoBanks = new Map<string, { provisioned: boolean; attempted: boolean }>();

export function getHindsightCircuitState() {
  return hindsightBreaker.getState();
}

/**
 * Provision a demo bank in Hindsight Cloud if it doesn't exist.
 * Uses the official Hindsight Cloud API: GET /stats to check existence,
 * PUT /banks/{bank_id} to create (idempotent, no POST endpoint).
 * Returns the bank identifier on success, throws on failure.
 */
export async function ensureDemoBankProvisioned(
  organizationId: number,
  bankId: string
): Promise<string> {
  const demoBankId = `${bankId}-demo`;

  // Check cache first
  const cached = provisionedDemoBanks.get(demoBankId);
  if (cached?.provisioned) {
    return demoBankId;
  }

  if (cached?.attempted) {
    throw new Error(`Demo bank ${demoBankId} provisioning was previously attempted and failed.`);
  }

  // Mark as attempted to prevent concurrent provisioning attempts
  provisionedDemoBanks.set(demoBankId, { provisioned: false, attempted: true });

  if (!isExternalHindsightConfigured()) {
    // If Hindsight Cloud not configured, demo mode uses local PostgreSQL fallback
    // The -demo suffix is handled locally by filtering isDemo=true
    provisionedDemoBanks.set(demoBankId, { provisioned: true, attempted: true });
    return demoBankId;
  }

  // When Hindsight Cloud is configured, verify the production bank exists
  // before attempting demo bank provisioning
  try {
    const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);

    // First check if the production bank exists
    const prodStatsUrl = new URL(
      `/v1/default/banks/${encodeURIComponent(bankId)}/stats`,
      base,
    );
    const prodStatsResp = await fetch(prodStatsUrl.toString(), {
      method: 'GET',
      headers: hindsightHeaders(),
      signal: AbortSignal.timeout(5000),
    });

    if (!prodStatsResp.ok) {
      if (prodStatsResp.status === 404) {
        throw new Error(`Production bank ${bankId} not found in Hindsight Cloud. Cannot create demo bank without valid production bank.`);
      }
      const errBody = await prodStatsResp.text();
      throw new Error(`Failed to verify production bank: HTTP ${prodStatsResp.status}: ${(await prodStatsResp.text()).slice(0, 160)}`);
    }

    // Production bank exists, now check demo bank
    const demoStatsUrl = new URL(
      `/v1/default/banks/${encodeURIComponent(demoBankId)}/stats`,
      base,
    );
    const demoStatsResp = await fetch(demoStatsUrl.toString(), {
      method: 'GET',
      headers: hindsightHeaders(),
      signal: AbortSignal.timeout(5000),
    });

    if (demoStatsResp.ok) {
      provisionedDemoBanks.set(demoBankId, { provisioned: true, attempted: true });
      return demoBankId;
    }

    if (demoStatsResp.status !== 404) {
      const errBody = await demoStatsResp.text();
      throw new Error(`Failed to check demo bank existence: HTTP ${demoStatsResp.status}: ${errBody.slice(0, 160)}`);
    }

    // Demo bank doesn't exist - provision it using PUT (official bank creation)
    const createUrl = new URL(
      `/v1/default/banks/${encodeURIComponent(demoBankId)}`,
      base,
    );
    const createResp = await fetch(createUrl.toString(), {
      method: 'PUT',
      headers: {
        ...hindsightHeaders(),
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        bank_id: demoBankId,
        display_name: `Demo Bank for Organization ${organizationId}`,
        vector_model: 'gemini-embedding-2',
      }),
    });

    if (!createResp.ok) {
      const errBody = await createResp.text();
      provisionedDemoBanks.delete(demoBankId); // Allow retry
      throw new Error(`Failed to provision demo bank: HTTP ${createResp.status}: ${errBody.slice(0, 160)}`);
    }

    const createData = (await createResp.json()) as Record<string, unknown>;
    const createdBankId = typeof createData.bank_id === 'string' ? createData.bank_id : demoBankId;

    if (createdBankId !== demoBankId) {
      throw new Error(`Demo bank provisioned with unexpected ID: ${createdBankId} (expected ${demoBankId})`);
    }

    provisionedDemoBanks.set(demoBankId, { provisioned: true, attempted: true });
    return demoBankId;
  } catch (err) {
    provisionedDemoBanks.delete(demoBankId); // Allow retry on next call
    throw err;
  }

  try {
    const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);

    // Check if demo bank already exists
    const statsUrl = new URL(
      `/v1/default/banks/${encodeURIComponent(demoBankId)}/stats`,
      base,
    );
    const statsResp = await fetch(statsUrl.toString(), {
      method: 'GET',
      headers: hindsightHeaders(),
      signal: AbortSignal.timeout(5000),
    });

    if (statsResp.ok) {
      // Bank exists
      provisionedDemoBanks.set(demoBankId, { provisioned: true, attempted: true });
      return demoBankId;
    }

    if (statsResp.status !== 404) {
      const errBody = await statsResp.text();
      throw new Error(`Failed to check demo bank existence: HTTP ${statsResp.status}: ${errBody.slice(0, 160)}`);
    }

    // Bank doesn't exist - provision it
    const createUrl = new URL(
      `/v1/default/banks`,
      base,
    );
    const createResp = await fetch(createUrl.toString(), {
      method: 'POST',
      headers: {
        ...hindsightHeaders(),
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        bank_id: demoBankId,
        display_name: `Demo Bank for Organization ${organizationId}`,
        vector_model: 'gemini-embedding-2',
      }),
    });

    if (!createResp.ok) {
      const errBody = await createResp.text();
      provisionedDemoBanks.delete(demoBankId); // Allow retry
      throw new Error(`Failed to provision demo bank: HTTP ${createResp.status}: ${errBody.slice(0, 160)}`);
    }

    const createData = (await createResp.json()) as Record<string, unknown>;
    const createdBankId = typeof createData.bank_id === 'string' ? createData.bank_id : demoBankId;

    if (createdBankId !== demoBankId) {
      throw new Error(`Demo bank provisioned with unexpected ID: ${createdBankId} (expected ${demoBankId})`);
    }

    provisionedDemoBanks.set(demoBankId, { provisioned: true, attempted: true });
    return demoBankId;
  } catch (err) {
    provisionedDemoBanks.delete(demoBankId); // Allow retry on next call
    throw err;
  }
}

export type MemoryType = 'incident' | 'resolution' | 'pattern' | 'organizational';
export type MemoryOutcome = 'worked' | 'failed' | 'neutral';
export type ExternalOpStatus = 'succeeded' | 'failed' | 'unconfigured';

export interface ExternalRecallItem {
  id: string | null;
  text: string;
  type: string | null;
  context: string | null;
  score: number | null;
}

export interface ExternalRetainResponseSummary {
  httpStatus: number | null;
  success: boolean;
  bankId: string;
  itemsCount: number | null;
  async: boolean | null;
  operationId: string | null;
}

export function isExternalHindsightConfigured(): boolean {
  const base = process.env.HINDSIGHT_BASE_URL?.trim();
  const key = process.env.HINDSIGHT_API_KEY?.trim();
  return Boolean(base && key);
}

function validateHindsightUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid Hindsight base URL protocol.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('Blocked metadata host for Hindsight base URL.');
  }
  return parsed;
}

function hindsightHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${process.env.HINDSIGHT_API_KEY}`,
  };
}

export async function checkHindsightConnectivity(bankId: string): Promise<{
  externalConfigured: boolean;
  externalReachable: boolean;
  statusCode: number | null;
  bankId: string;
  bankExists: boolean | null;
  externalMemoryCount: number | null;
  externalStats: Record<string, unknown> | null;
  detail: string;
}> {
  if (!isExternalHindsightConfigured()) {
    return {
      externalConfigured: false,
      externalReachable: false,
      statusCode: null,
      bankId,
      bankExists: null,
      externalMemoryCount: null,
      externalStats: null,
      detail: 'HINDSIGHT_BASE_URL / HINDSIGHT_API_KEY not configured; using PostgreSQL + Gemini vector fallback.',
    };
  }

  try {
    const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);
    const endpoint = new URL('/health', base);
    const response = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: hindsightHeaders(),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      const body = await response.text();
      if (response.status >= 500) hindsightBreaker.recordFailure();
      return {
        externalConfigured: true,
        externalReachable: false,
        statusCode: response.status,
        bankId,
        bankExists: null,
        externalMemoryCount: null,
        externalStats: null,
        detail: `External Hindsight returned HTTP ${response.status}: ${body.slice(0, 120)}`,
      };
    }

    hindsightBreaker.recordSuccess();
    let bankExists: boolean | null = null;
    let externalMemoryCount: number | null = null;
    let externalStats: Record<string, unknown> | null = null;

    if (bankId && bankId !== 'healthcheck') {
      try {
        const statsUrl = new URL(
          `/v1/default/banks/${encodeURIComponent(bankId)}/stats`,
          base,
        );
        const statsResp = await fetch(statsUrl.toString(), {
          method: 'GET',
          headers: hindsightHeaders(),
          signal: AbortSignal.timeout(5000),
        });
        if (statsResp.ok) {
          const statsData = (await statsResp.json()) as Record<string, unknown>;
          bankExists = true;
          externalStats = statsData;
          const numericCandidate =
            typeof statsData.total_nodes === 'number'
              ? statsData.total_nodes
              : typeof statsData.total_memories === 'number'
                ? statsData.total_memories
                : typeof statsData.total_documents === 'number'
                  ? statsData.total_documents
                  : typeof statsData.node_count === 'number'
                    ? statsData.node_count
                    : null;
          externalMemoryCount = numericCandidate;
        } else if (statsResp.status === 404) {
          bankExists = false;
          externalMemoryCount = 0;
        }
      } catch {
        // stats lookup is non-fatal; health check succeeded
      }
    }

    return {
      externalConfigured: true,
      externalReachable: true,
      statusCode: response.status,
      bankId,
      bankExists,
      externalMemoryCount,
      externalStats,
      detail: `Connected to external Hindsight API for bank ${bankId}.`,
    };
  } catch (err) {
    hindsightBreaker.recordFailure();
    return {
      externalConfigured: true,
      externalReachable: false,
      statusCode: null,
      bankId,
      bankExists: null,
      externalMemoryCount: null,
      externalStats: null,
      detail: err instanceof Error ? err.message : 'External Hindsight health check failed.',
    };
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

function lexicalOverlapScore(query: string, text: string): number {
  const qTokens = new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9_.-]+/)
      .filter((t) => t.length >= 3),
  );
  if (qTokens.size === 0) return 0;
  const targetLower = text.toLowerCase();
  let matches = 0;
  for (const token of qTokens) {
    if (targetLower.includes(token)) {
      matches += 1;
    }
  }
  return matches / qTokens.size;
}

export async function retainMemory(params: {
  organizationId: number;
  bankId: string;
  memoryType: MemoryType;
  sourceIncidentId?: number | null;
  title: string;
  content: string;
  structuredData?: Record<string, unknown>;
  outcome?: MemoryOutcome;
  confidence?: number;
  isDemo?: boolean;
  linkToMemoryIds?: Array<{ targetId: number; relationType: string; weight?: number }>;
}): Promise<{
  confirmed: boolean;
  deduplicated: boolean;
  memory: typeof hindsightMemories.$inferSelect;
  storageBackend: string;
  externalSynced: boolean;
  externalStatus: ExternalOpStatus;
  externalResponse: ExternalRetainResponseSummary | null;
  externalError?: string;
}> {
  const safeTitle = redactSensitiveText(params.title.trim());
  const safeContent = redactSensitiveText(params.content.trim());
  const normalizedContent = `${params.memoryType}:${safeTitle}:${safeContent}:${params.outcome ?? 'neutral'}`;
  const contentHash = crypto
    .createHash('sha256')
    .update(normalizedContent)
    .digest('hex');

  const existing = await db
    .select()
    .from(hindsightMemories)
    .where(
      and(
        eq(hindsightMemories.organizationId, params.organizationId),
        eq(hindsightMemories.contentHash, contentHash),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    const row = existing[0];
    const wasExternal = row.storageBackend === 'hindsight_cloud';
    return {
      confirmed: true,
      deduplicated: true,
      memory: row,
      storageBackend: row.storageBackend,
      externalSynced: wasExternal,
      externalStatus: wasExternal
        ? 'succeeded'
        : isExternalHindsightConfigured()
          ? 'failed'
          : 'unconfigured',
      externalResponse: row.externalMemoryId
        ? {
            httpStatus: 200,
            success: true,
            bankId: row.bankId,
            itemsCount: 1,
            async: false,
            operationId: row.externalMemoryId,
          }
        : null,
    };
  }

  let embedding: number[] = [];
  try {
    embedding = await generateEmbedding(`${params.title}\n${params.content}`);
  } catch (err) {
    console.warn('Embedding fallback during retainMemory:', err);
  }

  let externalMemoryId: string | null = null;
  let storageBackend = 'postgres_gemini_vector';
  let externalSynced = false;
  let externalStatus: ExternalOpStatus = isExternalHindsightConfigured()
    ? 'failed'
    : 'unconfigured';
  let externalResponse: ExternalRetainResponseSummary | null = null;
  let externalError: string | undefined;

  if (isExternalHindsightConfigured() && !hindsightBreaker.canExecute()) {
    externalStatus = 'failed';
    externalError = 'External Hindsight circuit breaker open after repeated errors; stored in PostgreSQL fallback.';
  } else if (isExternalHindsightConfigured()) {
    try {
      const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);
      const endpoint = new URL(
        `/v1/default/banks/${encodeURIComponent(params.bankId)}/memories`,
        base,
      );
      const response = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: hindsightHeaders(),
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          async: false,
          items: [
            {
              content: `${safeTitle}\n\n${safeContent}`,
              context: JSON.stringify({
                memoryType: params.memoryType,
                outcome: params.outcome ?? 'neutral',
                sourceIncidentId: params.sourceIncidentId ?? null,
                ...(params.structuredData ?? {}),
              }),
              timestamp: new Date().toISOString(),
            },
          ],
        }),
      });

      if (!response.ok) {
        const errBody = await response.text();
        if (response.status >= 500) hindsightBreaker.recordFailure();
        externalStatus = 'failed';
        externalError = `External Hindsight retain returned HTTP ${response.status}: ${errBody.slice(0, 160)}`;
        externalResponse = {
          httpStatus: response.status,
          success: false,
          bankId: params.bankId,
          itemsCount: null,
          async: null,
          operationId: null,
        };
      } else {
        const data = (await response.json()) as Record<string, unknown>;
        const operationId =
          typeof data.operation_id === 'string' && data.operation_id.trim()
            ? data.operation_id.trim()
            : typeof data.id === 'string' && data.id.trim()
              ? data.id.trim()
              : null;
        const okFlag = data.success === true || Boolean(operationId);

        externalResponse = {
          httpStatus: response.status,
          success: okFlag,
          bankId: typeof data.bank_id === 'string' ? data.bank_id : params.bankId,
          itemsCount: typeof data.items_count === 'number' ? data.items_count : null,
          async: typeof data.async === 'boolean' ? data.async : null,
          operationId,
        };

        if (okFlag) {
          hindsightBreaker.recordSuccess();
          externalMemoryId = operationId;
          storageBackend = 'hindsight_cloud';
          externalSynced = true;
          externalStatus = 'succeeded';
        } else {
          externalStatus = 'failed';
          externalError = 'External Hindsight retain response indicated success=false without operation_id.';
        }
      }
    } catch (err) {
      hindsightBreaker.recordFailure();
      externalStatus = 'failed';
      externalError = err instanceof Error ? err.message : 'External Hindsight request failed';
    }
  }

  const [inserted] = await db
    .insert(hindsightMemories)
    .values({
      organizationId: params.organizationId,
      bankId: params.bankId,
      memoryType: params.memoryType,
      sourceIncidentId: params.sourceIncidentId ?? null,
      title: safeTitle,
      content: safeContent,
      structuredDataJson: params.structuredData ?? {},
      outcome: params.outcome ?? 'neutral',
      confidence: Math.max(10, Math.min(100, params.confidence ?? 80)),
      contentHash,
      embeddingJson: embedding,
      externalMemoryId,
      storageBackend,
      isDemo: Boolean(params.isDemo),
    })
    .returning();

  if (params.linkToMemoryIds?.length) {
    for (const edge of params.linkToMemoryIds) {
      if (edge.targetId !== inserted.id) {
        await db.insert(hindsightMemoryEdges).values({
          organizationId: params.organizationId,
          sourceMemoryId: inserted.id,
          targetMemoryId: edge.targetId,
          relationType: edge.relationType,
          weight: edge.weight ?? 85,
        });
      }
    }
  }

  return {
    confirmed: true,
    deduplicated: false,
    memory: inserted,
    storageBackend,
    externalSynced,
    externalStatus,
    externalResponse,
    externalError,
  };
}

export async function recallMemories(params: {
  organizationId: number;
  bankId: string;
  query: string;
  incidentId?: number | null;
  limit?: number;
  isDemo?: boolean;
  recordTrace?: boolean;
}): Promise<{
  memories: RecalledMemoryContext[];
  retrievalId: number | null;
  latencyMs: number;
  storageBackend: string;
  externalRecallStatus: ExternalOpStatus;
  externalRecallHttpStatus: number | null;
  externalRecallUsed: boolean;
  externalRecallResultsCount: number;
  externalResults: ExternalRecallItem[];
  externalError?: string;
}> {
  const start = Date.now();
  const limit = params.limit ?? 6;
  const isDemo = Boolean(params.isDemo);

  let externalRecallStatus: ExternalOpStatus = isExternalHindsightConfigured()
    ? 'failed'
    : 'unconfigured';
  let externalRecallHttpStatus: number | null = null;
  let externalRecallUsed = false;
  let externalResults: ExternalRecallItem[] = [];
  let externalError: string | undefined;

  if (isExternalHindsightConfigured() && !hindsightBreaker.canExecute()) {
    externalRecallStatus = 'failed';
    externalError = 'External Hindsight circuit breaker open; using PostgreSQL vector fallback.';
  } else if (isExternalHindsightConfigured()) {
    try {
      const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);
      const endpoint = new URL(
        `/v1/default/banks/${encodeURIComponent(params.bankId)}/memories/recall`,
        base,
      );
      const extResp = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: hindsightHeaders(),
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          query: redactSensitiveText(params.query).slice(0, 1000),
          max_tokens: 2048,
        }),
      });
      externalRecallHttpStatus = extResp.status;

      if (extResp.ok) {
        hindsightBreaker.recordSuccess();
        const extData = (await extResp.json()) as { results?: Array<Record<string, unknown>> };
        externalRecallStatus = 'succeeded';
        externalRecallUsed = true;
        if (Array.isArray(extData.results)) {
          externalResults = extData.results.map((item) => ({
            id: typeof item.id === 'string' ? item.id : null,
            text:
              typeof item.text === 'string'
                ? item.text
                : typeof item.content === 'string'
                  ? item.content
                  : JSON.stringify(item),
            type: typeof item.type === 'string' ? item.type : null,
            context: typeof item.context === 'string' ? item.context : null,
            score: typeof item.score === 'number' ? item.score : null,
          }));
        }
      } else {
        if (extResp.status >= 500) hindsightBreaker.recordFailure();
        const errBody = await extResp.text();
        externalRecallStatus = 'failed';
        externalError = `External Hindsight recall returned HTTP ${extResp.status}: ${errBody.slice(0, 140)}`;
      }
    } catch (err) {
      hindsightBreaker.recordFailure();
      externalRecallStatus = 'failed';
      externalError = err instanceof Error ? err.message : 'External Hindsight recall failed';
    }
  }

  const candidates = await db
    .select()
    .from(hindsightMemories)
    .where(
      and(
        eq(hindsightMemories.organizationId, params.organizationId),
        eq(hindsightMemories.isDemo, isDemo),
      ),
    )
    .orderBy(desc(hindsightMemories.createdAt))
    .limit(120);

  let recalled: RecalledMemoryContext[] = [];
  if (candidates.length > 0) {
    let queryEmbedding: number[] = [];
    try {
      queryEmbedding = await generateEmbedding(params.query);
    } catch (err) {
      console.warn('Query embedding fallback during recallMemories:', err);
    }

    const scored = candidates.map((mem) => {
      const memVec = Array.isArray(mem.embeddingJson) ? mem.embeddingJson : [];
      const vecSim =
        queryEmbedding.length > 0 && memVec.length === queryEmbedding.length
          ? cosineSimilarity(queryEmbedding, memVec)
          : 0;
      const lexSim = lexicalOverlapScore(
        params.query,
        `${mem.title} ${mem.content} ${JSON.stringify(mem.structuredDataJson)}`,
      );

      const combined =
        queryEmbedding.length > 0 && memVec.length === queryEmbedding.length
          ? vecSim * 0.72 + lexSim * 0.28
          : lexSim;

      const similarityScore = Math.round(Math.max(0, Math.min(1, combined)) * 100);
      return {
        mem,
        similarityScore,
      };
    });

    scored.sort((a, b) => b.similarityScore - a.similarityScore);

    recalled = scored
      .filter((item) => item.similarityScore >= 18)
      .slice(0, limit)
      .map(({ mem, similarityScore }) => ({
        memoryId: mem.id,
        sourceIncidentId: mem.sourceIncidentId,
        memoryType: mem.memoryType,
        title: mem.title,
        content: mem.content,
        outcome: mem.outcome,
        similarityScore,
        confidence: mem.confidence,
      }));
  }

  const latencyMs = Date.now() - start;
  const topScore = recalled.length > 0 ? recalled[0].similarityScore : 0;
  const storageBackend = externalRecallUsed
    ? externalResults.length > 0
      ? 'hindsight_cloud'
      : 'hindsight_cloud_empty'
    : 'postgres_gemini_vector';

  const summaryText = externalRecallUsed
    ? `Hindsight Cloud recall: ${externalResults.length} external matches (HTTP ${externalRecallHttpStatus}); PostgreSQL vector index: ${recalled.length} matches${recalled.length > 0 ? ` (top ${topScore}%)` : ''}.`
    : externalError
      ? `Hindsight Cloud recall failed (${externalError}); PostgreSQL vector fallback: ${recalled.length} matches${recalled.length > 0 ? ` (top ${topScore}%)` : ''}.`
      : `PostgreSQL vector fallback (external Hindsight unconfigured): ${recalled.length} matches${recalled.length > 0 ? ` (top ${topScore}%)` : ''}.`;

  let retrievalId: number | null = null;
  if (params.recordTrace !== false) {
    try {
      const [trace] = await db
        .insert(hindsightRetrievals)
        .values({
          organizationId: params.organizationId,
          incidentId: params.incidentId ?? null,
          queryText: params.query.slice(0, 1000),
          recalledMemoryIdsJson: recalled.map((m) => m.memoryId),
          topSimilarityScore: topScore,
          reflectionSummary: summaryText,
          latencyMs,
          storageBackend,
          isDemo,
        })
        .returning();
      retrievalId = trace.id;
    } catch (err) {
      // Log but don't fail the recall operation
      console.error('Failed to record retrieval trace:', err);
      // retrievalId remains null - the recall itself succeeded
    }
  }

  return {
    memories: recalled,
    retrievalId,
    latencyMs,
    storageBackend,
    externalRecallStatus,
    externalRecallHttpStatus,
    externalRecallUsed,
    externalRecallResultsCount: externalResults.length,
    externalResults,
    externalError,
  };
}

export async function reflectOnMemories(params: {
  organizationId: number;
  bankId: string;
  query: string;
  incidentId?: number | null;
  isDemo?: boolean;
  model?: string | null;
}) {
  const recalled = await recallMemories({
    organizationId: params.organizationId,
    bankId: params.bankId,
    query: params.query,
    incidentId: params.incidentId,
    isDemo: params.isDemo,
    limit: 8,
    recordTrace: true,
  });

  let externalReflectStatus: ExternalOpStatus = isExternalHindsightConfigured()
    ? 'failed'
    : 'unconfigured';
  let externalReflectHttpStatus: number | null = null;
  let externalReflectText: string | null = null;
  let externalReflectBasedOn: unknown[] = [];
  let externalReflectUsed = false;
  let externalReflectError: string | undefined;

  if (isExternalHindsightConfigured() && !hindsightBreaker.canExecute()) {
    externalReflectStatus = 'failed';
    externalReflectError = 'External Hindsight circuit breaker open; skipping external reflection.';
  } else if (isExternalHindsightConfigured()) {
    try {
      const base = validateHindsightUrl(process.env.HINDSIGHT_BASE_URL!);
      const endpoint = new URL(
        `/v1/default/banks/${encodeURIComponent(params.bankId)}/reflect`,
        base,
      );
      const extResp = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: hindsightHeaders(),
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ query: redactSensitiveText(params.query).slice(0, 1000) }),
      });
      externalReflectHttpStatus = extResp.status;

      if (extResp.ok) {
        hindsightBreaker.recordSuccess();
        const extData = (await extResp.json()) as {
          text?: string;
          based_on?: unknown[];
        };
        if (typeof extData.text === 'string' && extData.text.trim()) {
          externalReflectText = extData.text.trim();
          externalReflectBasedOn = Array.isArray(extData.based_on) ? extData.based_on : [];
          externalReflectUsed = true;
          externalReflectStatus = 'succeeded';
        } else {
          externalReflectStatus = 'failed';
          externalReflectError = 'External Hindsight /reflect returned empty text.';
        }
      } else {
        if (extResp.status >= 500) hindsightBreaker.recordFailure();
        const errBody = await extResp.text();
        externalReflectStatus = 'failed';
        externalReflectError = `External Hindsight reflect returned HTTP ${extResp.status}: ${errBody.slice(0, 140)}`;
      }
    } catch (err) {
      hindsightBreaker.recordFailure();
      externalReflectStatus = 'failed';
      externalReflectError = err instanceof Error ? err.message : 'External Hindsight reflect failed';
    }
  }

  let reflection: {
    reflectionSummary: string;
    recurringPatterns: string[];
    recommendedApproach: string;
    avoidApproaches: string[];
  };

  if (recalled.memories.length > 0) {
    reflection = await reflectWithGemini({
      query: params.query,
      memories: recalled.memories,
      model: params.model,
    });
  } else if (externalReflectText) {
    reflection = {
      reflectionSummary: externalReflectText,
      recurringPatterns: [],
      recommendedApproach:
        'Follow verified guidance from Hindsight Cloud reflection and inspect active incident telemetry.',
      avoidApproaches: [],
    };
  } else {
    reflection = {
      reflectionSummary:
        'No matching historical incidents or resolution patterns exist in this bank yet for this query.',
      recurringPatterns: [],
      recommendedApproach:
        'Gather diagnostics safely, resolve the incident, and retain the verified outcome into Hindsight.',
      avoidApproaches: [],
    };
  }

  return {
    recalled: recalled.memories,
    retrievalId: recalled.retrievalId,
    recallMeta: {
      storageBackend: recalled.storageBackend,
      externalRecallStatus: recalled.externalRecallStatus,
      externalRecallHttpStatus: recalled.externalRecallHttpStatus,
      externalRecallUsed: recalled.externalRecallUsed,
      externalRecallResultsCount: recalled.externalRecallResultsCount,
      externalResults: recalled.externalResults,
      externalError: recalled.externalError,
    },
    externalReflectUsed,
    externalReflectStatus,
    externalReflectHttpStatus,
    externalReflectText,
    externalReflectBasedOn,
    externalReflectError,
    reflection,
  };
}
