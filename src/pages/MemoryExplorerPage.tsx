import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { api, type MemoryRecord } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { StatusText, formatRelativeTime } from '../components/StatusText.tsx';

interface ExternalRecallItem {
  id: string | null;
  text: string;
  type: string | null;
  context: string | null;
  score: number | null;
}

interface RecallResultPayload {
  memories: Array<{
    memoryId: number;
    sourceIncidentId: number | null;
    title: string;
    outcome: string;
    similarityScore: number;
  }>;
  storageBackend: string;
  latencyMs: number;
  externalRecallStatus: 'succeeded' | 'failed' | 'unconfigured';
  externalRecallHttpStatus: number | null;
  externalRecallUsed: boolean;
  externalRecallResultsCount: number;
  externalResults: ExternalRecallItem[];
  externalError?: string;
}

interface ReflectResultPayload {
  recalled: Array<{
    memoryId: number;
    sourceIncidentId: number | null;
    title: string;
    outcome: string;
    similarityScore: number;
  }>;
  recallMeta?: {
    storageBackend: string;
    externalRecallStatus: 'succeeded' | 'failed' | 'unconfigured';
    externalRecallHttpStatus: number | null;
    externalRecallUsed: boolean;
    externalRecallResultsCount: number;
    externalResults: ExternalRecallItem[];
    externalError?: string;
  };
  externalReflectUsed: boolean;
  externalReflectStatus: 'succeeded' | 'failed' | 'unconfigured';
  externalReflectHttpStatus: number | null;
  externalReflectText: string | null;
  externalReflectBasedOn?: unknown[];
  externalReflectError?: string;
  reflection: {
    reflectionSummary: string;
    recurringPatterns: string[];
    recommendedApproach: string;
    avoidApproaches: string[];
  };
}

export function MemoryExplorerPage() {
  const queryClient = useQueryClient();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const role = profile?.membership.role ?? 'member';
  const canRetain = role === 'owner' || role === 'admin' || role === 'engineer';

  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [queryText, setQueryText] = useState('');
  const [recallOnlyResult, setRecallOnlyResult] = useState<RecallResultPayload | null>(null);
  const [reflectResult, setReflectResult] = useState<ReflectResultPayload | null>(null);
  const [retainFeedback, setRetainFeedback] = useState<{
    externalSynced: boolean;
    externalStatus: string;
    memoryId: number;
    operationId: string | null;
    externalError?: string;
  } | null>(null);

  const [showRetain, setShowRetain] = useState(false);
  const [memType, setMemType] = useState('organizational');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memOutcome, setMemOutcome] = useState('neutral');

  const { data, isLoading } = useQuery({
    queryKey: ['memory'],
    queryFn: api.getMemoryHistory,
  });

  const { data: statusData } = useQuery({
    queryKey: ['memory-status'],
    queryFn: api.getMemoryStatus,
  });

  const recallMutation = useMutation({
    mutationFn: () => api.recallMemory(queryText),
    onSuccess: (res: RecallResultPayload) => {
      setRecallOnlyResult(res);
      setReflectResult(null);
      queryClient.invalidateQueries({ queryKey: ['memory'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Recall failed.', 'error'),
  });

  const reflectMutation = useMutation({
    mutationFn: () => api.reflectMemory(queryText),
    onSuccess: (res: ReflectResultPayload) => {
      setReflectResult(res);
      setRecallOnlyResult(null);
      queryClient.invalidateQueries({ queryKey: ['memory'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Reflect failed.', 'error'),
  });

  const retainMutation = useMutation({
    mutationFn: () =>
      api.retainMemory({
        memoryType: memType,
        title: memTitle,
        content: memContent,
        outcome: memOutcome,
        confidence: 90,
      }),
    onSuccess: (res) => {
      setRetainFeedback({
        externalSynced: Boolean(res.externalSynced),
        externalStatus: res.externalStatus || (res.externalSynced ? 'succeeded' : 'failed'),
        memoryId: res.memory?.id,
        operationId: res.externalResponse?.operationId ?? res.memory?.externalMemoryId ?? null,
        externalError: res.externalError,
      });
      setShowRetain(false);
      setMemTitle('');
      setMemContent('');
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      queryClient.invalidateQueries({ queryKey: ['memory-status'] });
      pushToast(
        res.externalSynced
          ? 'Memory retained to Hindsight Cloud and PostgreSQL.'
          : 'Memory saved to PostgreSQL fallback.',
        res.externalSynced ? 'success' : 'info',
      );
    },
  });

  const memories: MemoryRecord[] = data?.memories ?? [];
  const edges: Array<{ id: number; sourceMemoryId: number; targetMemoryId: number; relationType: string }> =
    data?.edges ?? [];
  const retrievals: Array<{
    id: number;
    incidentId: number | null;
    queryText: string;
    recalledMemoryIdsJson: number[];
    topSimilarityScore: number;
    reflectionSummary: string;
    latencyMs: number;
    storageBackend: string;
    createdAt: string;
  }> = data?.retrievals ?? [];

  const filteredMemories = memories.filter(
    (m) => typeFilter === 'all' || m.memoryType === typeFilter,
  );

  // Interactive orbital radial layout for up to 12 most recent memories
  const graphNodes = memories.slice(0, 12);
  const nodePositions = new Map<number, { x: number; y: number }>();
  graphNodes.forEach((node, idx) => {
    const angle = (idx / Math.max(1, graphNodes.length)) * Math.PI * 2 - Math.PI / 2;
    const radius = idx % 2 === 0 ? 132 : 84;
    nodePositions.set(node.id, {
      x: 290 + Math.cos(angle) * radius * 1.25,
      y: 175 + Math.sin(angle) * radius * 0.92,
    });
  });

  const activeNode =
    graphNodes.find((n) => n.id === selectedNodeId) ?? graphNodes[0] ?? null;

  const conn = statusData?.connectivity;
  const activeRecallMeta =
    reflectResult?.recallMeta ??
    (recallOnlyResult
      ? {
          storageBackend: recallOnlyResult.storageBackend,
          externalRecallStatus: recallOnlyResult.externalRecallStatus,
          externalRecallHttpStatus: recallOnlyResult.externalRecallHttpStatus,
          externalRecallUsed: recallOnlyResult.externalRecallUsed,
          externalRecallResultsCount: recallOnlyResult.externalRecallResultsCount,
          externalResults: recallOnlyResult.externalResults,
          externalError: recallOnlyResult.externalError,
        }
      : null);
  const activeLocalMatches = reflectResult?.recalled ?? recallOnlyResult?.memories ?? [];

  return (
    <PageTransition className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#22D3EE]">Persistent Knowledge Graph</p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F7FB] mt-0.5">
            Hindsight Memory Explorer
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-0.5">
            Clear separation between external Hindsight Cloud memory and PostgreSQL vector fallback
          </p>
        </div>

        {canRetain && (
          <button
            type="button"
            onClick={() => setShowRetain(!showRetain)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Retain Memory</span>
          </button>
        )}
      </div>

      {/* External vs Local Storage Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>External Hindsight Cloud</span>
            </span>
            <span className="font-mono text-[#64748B]">
              {conn?.externalReachable
                ? `HTTP ${conn.statusCode ?? 200}`
                : conn?.externalConfigured
                  ? 'Unreachable'
                  : 'Unconfigured'}
            </span>
          </div>
          <p
            className={`text-base font-semibold ${
              conn?.externalReachable ? 'text-[#34D399]' : 'text-[#FBBF24]'
            }`}
          >
            {conn?.externalReachable
              ? 'Connected'
              : conn?.externalConfigured
                ? 'Fallback Active'
                : 'Local Fallback Mode'}
          </p>
          <p className="font-mono text-[11px] text-[#64748B] truncate">
            Bank: {statusData?.bankId ?? '—'}
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Cloud Bank Memory Count</span>
            <span className="font-mono text-[#64748B]">
              {conn?.bankExists === true
                ? 'active'
                : conn?.bankExists === false
                  ? 'empty'
                  : 'pending'}
            </span>
          </div>
          <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">
            {typeof conn?.externalMemoryCount === 'number' ? conn.externalMemoryCount : '—'}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {conn?.externalMemoryCount !== null && conn?.externalMemoryCount !== undefined
              ? 'Reported by Hindsight Cloud /stats'
              : 'External /stats count unavailable'}
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#2DD4BF]" />
              <span>PostgreSQL Vector Mirror</span>
            </span>
            <span className="font-mono text-[#64748B]">Cloud SQL</span>
          </div>
          <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">
            {statusData?.storedCount ?? memories.length}
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            {memories.filter((m) => m.storageBackend === 'hindsight_cloud').length} cloud-synced ·{' '}
            {memories.filter((m) => m.storageBackend !== 'hindsight_cloud').length} local fallback
          </p>
        </div>
      </div>

      {retainFeedback && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-start gap-2.5 ${
            retainFeedback.externalSynced
              ? 'bg-emerald-950/30 border-[#34D399]/40 text-emerald-100'
              : 'bg-amber-950/30 border-[#FBBF24]/40 text-amber-100'
          }`}
        >
          {retainFeedback.externalSynced ? (
            <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p className="font-medium">
              {retainFeedback.externalSynced
                ? `Hindsight Cloud Retain Succeeded (Local Record #${retainFeedback.memoryId})`
                : `External Hindsight Cloud Retain ${retainFeedback.externalStatus.toUpperCase()} — Saved to PostgreSQL Fallback (#${retainFeedback.memoryId})`}
            </p>
            {retainFeedback.operationId && (
              <p className="font-mono text-[11px]">
                External Operation ID: {retainFeedback.operationId}
              </p>
            )}
            {retainFeedback.externalError && (
              <p className="font-mono text-[11px] text-[#FBBF24]">
                Error: {retainFeedback.externalError}
              </p>
            )}
          </div>
        </div>
      )}

      {showRetain && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            retainMutation.mutate();
          }}
          className="surface-elevated rounded-xl p-5 space-y-3"
        >
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Retain New Hindsight Memory
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={memType}
              onChange={(e) => setMemType(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
            >
              <option value="organizational">Organizational Memory</option>
              <option value="pattern">Pattern Memory</option>
              <option value="resolution">Resolution Memory</option>
              <option value="incident">Incident Memory</option>
            </select>
            <select
              value={memOutcome}
              onChange={(e) => setMemOutcome(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
            >
              <option value="neutral">Neutral Context</option>
              <option value="worked">Proven Worked Fix</option>
              <option value="failed">Failed Fix (Avoid)</option>
            </select>
            <input
              required
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder="Memory title..."
              className="px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
            />
          </div>
          <textarea
            required
            rows={2}
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="Operational architecture, escalation rule, or pattern knowledge..."
            className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRetain(false)}
              className="px-3 py-1.5 text-xs text-[#9BAEC5] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={retainMutation.isPending}
              className="px-4 py-1.5 rounded-lg bg-[#22D3EE] text-[#070B14] text-xs font-semibold cursor-pointer"
            >
              {retainMutation.isPending ? 'Retaining...' : 'Confirm Retain'}
            </button>
          </div>
        </form>
      )}

      {/* Recall & Reflect Workbench */}
      <div className="surface-panel rounded-xl p-5 space-y-4">
        <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
          Hindsight Recall &amp; Reflect Workbench
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!queryText.trim()) return;
            reflectMutation.mutate();
          }}
          className="flex flex-wrap gap-3"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Query symptoms, error codes, or services (e.g., SQLSTATE 53300, PgBouncer)..."
              className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
            />
          </div>
          <button
            type="button"
            disabled={!queryText.trim() || recallMutation.isPending || reflectMutation.isPending}
            onClick={() => recallMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 hover:border-[#22D3EE]/40 text-[#F4F7FB] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{recallMutation.isPending ? 'Recalling...' : 'Recall Only'}</span>
          </button>
          <button
            type="submit"
            disabled={!queryText.trim() || reflectMutation.isPending || recallMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{reflectMutation.isPending ? 'Reflecting...' : 'Recall & Reflect'}</span>
          </button>
        </form>

        {(activeRecallMeta || reflectResult) && (
          <div className="space-y-4 pt-3 border-t border-slate-800/70">
            {activeRecallMeta && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div
                  className={`p-3 rounded-lg border ${
                    activeRecallMeta.externalRecallUsed
                      ? 'bg-emerald-950/20 border-[#34D399]/35'
                      : 'bg-amber-950/20 border-[#FBBF24]/35'
                  }`}
                >
                  <p className="font-mono text-[11px] text-[#F4F7FB]">
                    External Recall:{' '}
                    <strong className={activeRecallMeta.externalRecallUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
                      {activeRecallMeta.externalRecallStatus.toUpperCase()}
                    </strong>
                    {activeRecallMeta.externalRecallHttpStatus
                      ? ` (HTTP ${activeRecallMeta.externalRecallHttpStatus})`
                      : ''}
                  </p>
                  <p className="text-[11px] text-[#9BAEC5] mt-1">
                    {activeRecallMeta.externalRecallUsed
                      ? `${activeRecallMeta.externalRecallResultsCount} memories returned by Hindsight Cloud`
                      : activeRecallMeta.externalError || 'External Hindsight unavailable; local fallback used'}
                  </p>
                </div>

                {reflectResult && (
                  <div
                    className={`p-3 rounded-lg border ${
                      reflectResult.externalReflectUsed
                        ? 'bg-emerald-950/20 border-[#34D399]/35'
                        : 'bg-amber-950/20 border-[#FBBF24]/35'
                    }`}
                  >
                    <p className="font-mono text-[11px] text-[#F4F7FB]">
                      External Reflect:{' '}
                      <strong className={reflectResult.externalReflectUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
                        {reflectResult.externalReflectStatus.toUpperCase()}
                      </strong>
                      {reflectResult.externalReflectHttpStatus
                        ? ` (HTTP ${reflectResult.externalReflectHttpStatus})`
                        : ''}
                    </p>
                    <p className="text-[11px] text-[#9BAEC5] mt-1">
                      {reflectResult.externalReflectUsed
                        ? 'Synthesized by Hindsight Cloud /reflect endpoint'
                        : reflectResult.externalReflectError || 'Using Gemini + PostgreSQL synthesis fallback'}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 surface-recessed rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-[#22D3EE]">
                    Hindsight Cloud ({activeRecallMeta?.externalRecallResultsCount ?? 0})
                  </p>
                  <span className="font-mono text-[11px] text-[#64748B]">hindsight_cloud</span>
                </div>
                {!activeRecallMeta?.externalRecallUsed ? (
                  <p className="text-[#9BAEC5]">
                    External Hindsight recall did not execute or failed. Local matches are shown separately.
                  </p>
                ) : activeRecallMeta.externalResults.length === 0 ? (
                  <p className="text-[#9BAEC5]">
                    Hindsight Cloud responded HTTP {activeRecallMeta.externalRecallHttpStatus} with 0 external matches.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {activeRecallMeta.externalResults.map((item, i) => (
                      <div key={item.id ?? i} className="p-2.5 rounded-lg border border-slate-800 bg-[#111C2C] space-y-1">
                        <div className="flex items-center justify-between font-mono text-[11px] text-[#22D3EE]">
                          <span>{item.id ? `ID: ${item.id}` : `Result #${i + 1}`}</span>
                          <span>{item.type ?? 'memory'}</span>
                        </div>
                        <p className="text-[#F4F7FB] leading-relaxed">{item.text}</p>
                      </div>
                    ))}
                  </div>
                )}
                {reflectResult?.externalReflectText && (
                  <div className="pt-2 border-t border-slate-800 space-y-1">
                    <p className="font-medium text-[#34D399]">External Cloud Reflection</p>
                    <p className="text-[#F4F7FB] leading-relaxed whitespace-pre-wrap">
                      {reflectResult.externalReflectText}
                    </p>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 surface-recessed rounded-lg p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-[#F4F7FB]">
                    PostgreSQL Vector Fallback ({activeLocalMatches.length})
                  </p>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    postgres_gemini_vector
                  </span>
                </div>
                {activeLocalMatches.length === 0 ? (
                  <p className="text-[#64748B]">No local vector matches exceeded threshold.</p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {activeLocalMatches.map((m) => (
                      <div
                        key={m.memoryId}
                        className="bg-[#111C2C] border border-slate-800 rounded-lg p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[#F4F7FB] truncate">{m.title}</p>
                          {m.sourceIncidentId && (
                            <Link
                              to={`/app/incidents/${m.sourceIncidentId}`}
                              className="font-mono text-[11px] text-[#22D3EE] hover:underline"
                            >
                              Incident #{m.sourceIncidentId}
                            </Link>
                          )}
                        </div>
                        <span className="font-mono text-[#22D3EE] shrink-0 tabular-nums">
                          {m.similarityScore}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {reflectResult && (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <p className="font-medium text-[#9BAEC5]">Local Synthesis Summary</p>
                    <p className="text-[#F4F7FB] leading-relaxed">
                      {reflectResult.reflection.reflectionSummary}
                    </p>
                    <p className="text-[#34D399]">
                      Recommended: {reflectResult.reflection.recommendedApproach}
                    </p>
                    {reflectResult.reflection.avoidApproaches.length > 0 && (
                      <p className="text-[#F87171]">
                        Avoid: {reflectResult.reflection.avoidApproaches.join('; ')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Dark Memory Graph + Retrieval Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 surface-panel rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Interactive Memory Graph
            </h2>
            <div className="flex items-center gap-4 text-[11px] font-mono text-[#9BAEC5]">
              <span className="text-[#34D399]">Worked</span>
              <span className="text-[#F87171]">Failed</span>
              <span className="text-[#22D3EE]">Pattern / Org</span>
              <span className="text-[#64748B] tabular-nums">
                {memories.length}n · {edges.length}e
              </span>
            </div>
          </div>

          <div className="relative bg-[#070B14] border border-slate-800/80 rounded-xl overflow-hidden bg-grid-subtle">
            <svg viewBox="0 0 580 350" className="w-full h-72 sm:h-80">
              <ellipse
                cx="290"
                cy="175"
                rx="170"
                ry="120"
                fill="none"
                stroke="rgba(34,211,238,0.1)"
                strokeDasharray="4 6"
              />
              {edges.map((edge) => {
                const src = nodePositions.get(edge.sourceMemoryId);
                const tgt = nodePositions.get(edge.targetMemoryId);
                if (!src || !tgt) return null;
                const stroke =
                  edge.relationType === 'failed_on'
                    ? '#F87171'
                    : edge.relationType === 'resolved_by'
                      ? '#34D399'
                      : '#22D3EE';
                const focused =
                  activeNode &&
                  (edge.sourceMemoryId === activeNode.id || edge.targetMemoryId === activeNode.id);
                return (
                  <line
                    key={edge.id}
                    x1={src.x}
                    y1={src.y}
                    x2={tgt.x}
                    y2={tgt.y}
                    stroke={stroke}
                    strokeOpacity={focused ? 0.9 : 0.35}
                    strokeWidth={focused ? 2 : 1.25}
                  />
                );
              })}

              {graphNodes.map((node) => {
                const pos = nodePositions.get(node.id)!;
                const isSelected = activeNode?.id === node.id;
                const fill =
                  node.outcome === 'worked'
                    ? '#34D399'
                    : node.outcome === 'failed'
                      ? '#F87171'
                      : '#22D3EE';
                return (
                  <g
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    onMouseEnter={() => setSelectedNodeId(node.id)}
                    className="cursor-pointer"
                  >
                    {isSelected && (
                      <circle cx={pos.x} cy={pos.y} r={24} fill={fill} fillOpacity={0.14} />
                    )}
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={isSelected ? 18 : 14}
                      fill="#101827"
                      stroke={fill}
                      strokeWidth={isSelected ? 2.4 : 1.6}
                    />
                    <text
                      x={pos.x}
                      y={pos.y + 3}
                      textAnchor="middle"
                      fill="#F4F7FB"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono"
                    >
                      #{node.id}
                    </text>
                  </g>
                );
              })}
            </svg>

            {activeNode && (
              <div className="border-t border-slate-800/80 bg-[#0A1020]/95 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] text-[#22D3EE]">
                    #{activeNode.id} · {activeNode.memoryType} ·{' '}
                    <StatusText status={activeNode.outcome} />
                  </p>
                  <p className="text-[#F4F7FB] truncate mt-0.5">{activeNode.title}</p>
                </div>
                {activeNode.sourceIncidentId && (
                  <Link
                    to={`/app/incidents/${activeNode.sourceIncidentId}`}
                    className="font-mono text-[11px] text-[#22D3EE] hover:underline shrink-0"
                  >
                    Open Incident #{activeNode.sourceIncidentId}
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 surface-panel rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Memory Activity Timeline
          </h2>
          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
            {retrievals.length === 0 ? (
              <p className="text-xs text-[#64748B]">No retrieval traces logged yet.</p>
            ) : (
              retrievals.slice(0, 12).map((r) => (
                <div key={r.id} className="surface-recessed rounded-lg p-3 space-y-1 text-xs">
                  <p className="text-[#F4F7FB] truncate">{r.queryText}</p>
                  <p className="text-[11px] text-[#9BAEC5] leading-snug">
                    {r.reflectionSummary}
                  </p>
                  <p className="font-mono text-[11px] text-[#64748B] tabular-nums">
                    {r.storageBackend} · {r.latencyMs}ms · {formatRelativeTime(r.createdAt)}
                    {r.incidentId ? (
                      <>
                        {' · '}
                        <Link
                          to={`/app/incidents/${r.incidentId}`}
                          className="text-[#22D3EE] hover:underline"
                        >
                          Incident #{r.incidentId}
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Stored Memory Bank Grid */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
            Stored Memory Entries ({filteredMemories.length})
          </h2>
          <div className="flex items-center gap-1 p-1 bg-[#101827] border border-slate-800/80 rounded-lg overflow-x-auto max-w-full">
            {['all', 'incident', 'resolution', 'pattern', 'organizational'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap ${
                  typeFilter === t
                    ? 'bg-[#142033] text-[#22D3EE]'
                    : 'text-[#9BAEC5] hover:text-[#F4F7FB]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-32 rounded-xl bg-[#111C2C]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredMemories.map((mem) => (
              <div key={mem.id} className="surface-panel rounded-xl p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-mono text-[#22D3EE]">
                    #{mem.id} · {mem.memoryType}
                    {mem.isDemo ? ' · demo' : ''}
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[#9BAEC5] tabular-nums">
                    <StatusText status={mem.outcome} />
                    <span>·</span>
                    <span>{mem.confidence}%</span>
                  </div>
                </div>
                <h3 className="text-sm font-semibold text-[#F4F7FB]">{mem.title}</h3>
                <p className="text-xs text-[#9BAEC5] leading-relaxed">{mem.content}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] pt-2 border-t border-slate-800/60">
                  <span
                    className={
                      mem.storageBackend === 'hindsight_cloud'
                        ? 'text-[#34D399]'
                        : 'text-[#FBBF24]'
                    }
                  >
                    {mem.storageBackend === 'hindsight_cloud'
                      ? `Hindsight Cloud Synced${mem.externalMemoryId ? ` (${mem.externalMemoryId})` : ''}`
                      : 'PostgreSQL Local Fallback'}
                  </span>
                  <div className="flex items-center gap-3 text-[#64748B]">
                    {mem.sourceIncidentId && (
                      <Link
                        to={`/app/incidents/${mem.sourceIncidentId}`}
                        className="text-[#22D3EE] hover:underline"
                      >
                        Incident #{mem.sourceIncidentId}
                      </Link>
                    )}
                    <span>{formatRelativeTime(mem.createdAt)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageTransition>
  );
}
