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
  } | null>(null);

  const [showRetain, setShowRetain] = useState(false);
  const [memType, setMemType] = useState('organizational');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memOutcome, setMemOutcome] = useState('neutral');

  const { data, isLoading, error } = useQuery({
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
      }),
    onSuccess: (res) => {
      setRetainFeedback({
        externalSynced: Boolean(res.externalSynced),
        externalStatus: res.externalStatus || (res.externalSynced ? 'succeeded' : 'failed'),
        memoryId: res.memory?.id,
      });
      setShowRetain(false);
      setMemTitle('');
      setMemContent('');
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      queryClient.invalidateQueries({ queryKey: ['memory-status'] });
      pushToast(
        res.externalSynced
          ? 'Lesson saved and synced with the external memory service.'
          : 'Lesson saved to workspace memory. External sync was not confirmed.',
        res.externalSynced ? 'success' : 'info',
      );
    },
    onError: (error) =>
      pushToast(error instanceof Error ? error.message : 'The lesson could not be saved.', 'error'),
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
  const visibleEdgeCount = edges.filter(
    (edge) => nodePositions.has(edge.sourceMemoryId) && nodePositions.has(edge.targetMemoryId),
  ).length;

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
  const workedLessons = memories.filter((memory) => memory.outcome === 'worked');
  const failedLessons = memories.filter((memory) => memory.outcome === 'failed');

  if (isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading past lessons">
        <div className="h-10 w-56 rounded-lg bg-[#111C2C] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((item) => <div key={item} className="h-28 rounded-xl bg-[#111C2C] animate-pulse" />)}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-5 rounded-xl bg-red-950/30 border border-red-500/35 text-sm text-red-200" role="alert">
        {error instanceof Error ? error.message : 'Past lessons could not be loaded.'}
      </div>
    );
  }

  return (
    <PageTransition className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F7FB]">
            Past Lessons
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-0.5">
            See what your team resolved, what worked, and what may help next time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/app/demo"
            className="inline-flex items-center min-h-[40px] px-3 rounded-lg border border-slate-700/80 text-sm text-[#C7D2E0] hover:border-[#22D3EE]/50"
          >
            Guided demo <span className="ml-1 text-xs text-[#8293A8]">(isolated sandbox)</span>
          </Link>
          {canRetain && (
            <button
              type="button"
              onClick={() => setShowRetain(!showRetain)}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-sm font-semibold"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Save a lesson</span>
            </button>
          )}
        </div>
      </div>

      {/* Live storage status */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>External memory sync</span>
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
                ? 'Not available; workspace memory is active'
                : 'Not configured; workspace memory is active'}
          </p>
          <p className="text-xs text-[#8293A8]">A failed sync does not mean a lesson was lost.</p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>External lessons</span>
          </div>
          <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">
            {typeof conn?.externalMemoryCount === 'number' ? conn.externalMemoryCount : '—'}
          </p>
          <p className="text-xs text-[#8293A8]">
            {conn?.externalMemoryCount !== null && conn?.externalMemoryCount !== undefined
              ? 'Count reported by the external memory service'
              : 'The external lesson count is not available'}
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#2DD4BF]" />
              <span>Workspace lessons</span>
            </span>
          </div>
          <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">
            {statusData?.storedCount ?? memories.length}
          </p>
          <p className="text-xs text-[#8293A8] tabular-nums">
            {memories.filter((m) => m.storageBackend === 'hindsight_cloud').length} synced ·{' '}
            {memories.filter((m) => m.storageBackend !== 'hindsight_cloud').length} workspace-only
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
                ? `Lesson #${retainFeedback.memoryId} saved and synced with the external memory service.`
                : `Lesson #${retainFeedback.memoryId} saved to workspace memory. External sync: ${retainFeedback.externalStatus}.`}
            </p>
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
          <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
            Save a lesson
          </h2>
          <p className="text-sm text-[#9BAEC5]">
            Record a real outcome or reusable approach. Do not mark an unverified idea as proven.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1.5 text-sm text-[#D5DEE9]">
              Lesson type
              <select
                value={memType}
                onChange={(e) => setMemType(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
              >
                <option value="organizational">Team guidance</option>
                <option value="pattern">Recurring pattern</option>
                <option value="resolution">Resolution</option>
                <option value="incident">Incident detail</option>
              </select>
            </label>
            <label className="space-y-1.5 text-sm text-[#D5DEE9]">
              Outcome
              <select
                value={memOutcome}
                onChange={(e) => setMemOutcome(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
              >
                <option value="neutral">Not yet verified</option>
                <option value="worked">Worked</option>
                <option value="failed">Did not work</option>
              </select>
            </label>
            <label className="sm:col-span-2 space-y-1.5 text-sm text-[#D5DEE9]">
              Lesson title
              <input
                required
                minLength={3}
                maxLength={180}
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder="Short lesson title"
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
              />
            </label>
          </div>
          <label className="block space-y-1.5 text-sm text-[#D5DEE9]">
            What should your team remember?
            <textarea
              required
              minLength={5}
              maxLength={4000}
              rows={4}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="What happened, what worked or failed, and any useful context."
              className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
            />
          </label>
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
              {retainMutation.isPending ? 'Saving…' : 'Save lesson'}
            </button>
          </div>
        </form>
      )}

      <section aria-labelledby="learning-summary-heading" className="space-y-4">
        <div>
          <h2 id="learning-summary-heading" className="font-display text-lg font-semibold text-[#F4F7FB]">
            What your team has learned
          </h2>
          <p className="text-sm text-[#9BAEC5] mt-1">
            These lessons come from saved incident outcomes. They can be used to find similar history during later investigations.
          </p>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="surface-panel rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#34D399]">What worked</h3>
            {workedLessons.length === 0 ? (
              <p className="text-sm text-[#8293A8]">No successful outcomes have been saved yet.</p>
            ) : (
              <ul className="space-y-3">
                {workedLessons.slice(0, 3).map((memory) => (
                  <li key={memory.id} className="space-y-1">
                    <p className="text-sm text-[#E8EEF6]">{memory.title}</p>
                    <p className="text-xs text-[#9BAEC5] line-clamp-3">{memory.content}</p>
                    {memory.sourceIncidentId && (
                      <Link to={`/app/incidents/${memory.sourceIncidentId}`} className="text-xs text-[#22D3EE] hover:underline">
                        From incident {memory.sourceIncidentId}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="surface-panel rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#F87171]">What did not work</h3>
            {failedLessons.length === 0 ? (
              <p className="text-sm text-[#8293A8]">No unsuccessful outcomes have been saved yet.</p>
            ) : (
              <ul className="space-y-3">
                {failedLessons.slice(0, 3).map((memory) => (
                  <li key={memory.id} className="space-y-1">
                    <p className="text-sm text-[#E8EEF6]">{memory.title}</p>
                    <p className="text-xs text-[#9BAEC5] line-clamp-3">{memory.content}</p>
                    {memory.sourceIncidentId && (
                      <Link to={`/app/incidents/${memory.sourceIncidentId}`} className="text-xs text-[#22D3EE] hover:underline">
                        From incident {memory.sourceIncidentId}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="surface-panel rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#E8EEF6]">How lessons help next time</h3>
            <p className="text-sm text-[#9BAEC5] leading-relaxed">
              When your team investigates a new incident, the system can search these saved outcomes for relevant patterns and resolutions.
            </p>
            <p className="text-xs text-[#8293A8]">
              Only lessons shown in this workspace are included here; no learning totals or success rates are estimated.
            </p>
          </div>
        </div>
      </section>

      {/* Search and reflect on actual lessons */}
      <div className="surface-panel rounded-xl p-5 space-y-4">
        <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
          Find and reflect on past lessons
        </h2>
        <p className="text-sm text-[#9BAEC5]">
          Search for similar incidents or ask for a summary of what worked before.
        </p>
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
              placeholder="Describe the issue or the lesson you are looking for…"
              aria-label="Search past lessons"
              className="w-full min-h-[44px] pl-9 pr-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
            />
          </div>
          <button
            type="button"
            disabled={!queryText.trim() || recallMutation.isPending || reflectMutation.isPending}
            onClick={() => recallMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 hover:border-[#22D3EE]/40 text-[#F4F7FB] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{recallMutation.isPending ? 'Searching…' : 'Find matching lessons'}</span>
          </button>
          <button
            type="submit"
            disabled={!queryText.trim() || reflectMutation.isPending || recallMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{reflectMutation.isPending ? 'Reflecting…' : 'Summarize past outcomes'}</span>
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
                  <p className="text-sm text-[#F4F7FB]">
                    External lesson search:{' '}
                    <strong className={activeRecallMeta.externalRecallUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
                      {activeRecallMeta.externalRecallUsed ? 'connected' : 'not available'}
                    </strong>
                  </p>
                  <p className="text-xs text-[#9BAEC5] mt-1">
                    {activeRecallMeta.externalRecallUsed
                      ? `${activeRecallMeta.externalRecallResultsCount} matches returned`
                      : 'Workspace lessons are shown separately below.'}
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
                    <p className="text-sm text-[#F4F7FB]">
                      Reflection source:{' '}
                      <strong className={reflectResult.externalReflectUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
                        {reflectResult.externalReflectUsed ? 'external memory service' : 'workspace reflection'}
                      </strong>
                    </p>
                    <p className="text-xs text-[#9BAEC5] mt-1">
                      {reflectResult.externalReflectUsed
                        ? 'The response was returned by the external memory service.'
                        : 'The external reflection was unavailable; workspace data was used.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 surface-recessed rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-[#22D3EE]">
                    {typeof activeRecallMeta?.externalRecallResultsCount === 'number'
                      ? `External memory matches (${activeRecallMeta.externalRecallResultsCount})`
                      : 'External memory matches'}
                  </p>
                  <span className="text-xs text-[#8293A8]">Separate from workspace matches</span>
                </div>
                {!activeRecallMeta?.externalRecallUsed ? (
                  <p className="text-[#9BAEC5]">
                    External search was not confirmed. Workspace matches are shown separately.
                  </p>
                ) : activeRecallMeta.externalResults.length === 0 ? (
                  <p className="text-[#9BAEC5]">
                    No matching lessons were returned by the external memory service.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {activeRecallMeta.externalResults.map((item, i) => (
                      <div key={item.id ?? i} className="p-2.5 rounded-lg border border-slate-800 bg-[#111C2C] space-y-1">
                        <div className="flex items-center justify-between text-xs text-[#22D3EE]">
                          <span>Lesson {i + 1}</span>
                          <span>{item.type ?? 'lesson'}</span>
                        </div>
                        <p className="text-[#F4F7FB] leading-relaxed">{item.text}</p>
                      </div>
                    ))}
                  </div>
                )}
                {reflectResult?.externalReflectText && (
                  <div className="pt-2 border-t border-slate-800 space-y-1">
                    <p className="font-medium text-[#34D399]">External memory reflection</p>
                    <p className="text-[#F4F7FB] leading-relaxed whitespace-pre-wrap">
                      {reflectResult.externalReflectText}
                    </p>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 surface-recessed rounded-lg p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-[#F4F7FB]">
                    Workspace matches ({activeLocalMatches.length})
                  </p>
                  <span className="text-xs text-[#8293A8]">Organization-scoped data</span>
                </div>
                {activeLocalMatches.length === 0 ? (
                  <p className="text-[#9BAEC5]">No similar lessons were found in this workspace.</p>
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
                    <p className="font-medium text-[#9BAEC5]">What may help next time</p>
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
              Lesson connections
            </h2>
            <div className="flex items-center gap-4 text-[11px] font-mono text-[#9BAEC5]">
              <span className="text-[#34D399]">Worked</span>
              <span className="text-[#F87171]">Failed</span>
              <span className="text-[#22D3EE]">Pattern / Org</span>
              <span className="text-[#8293A8] tabular-nums">
                {graphNodes.length} shown · {visibleEdgeCount} links
              </span>
            </div>
          </div>

          <div className="relative bg-[#070B14] border border-slate-800/80 rounded-xl overflow-hidden bg-grid-subtle">
            <svg viewBox="0 0 580 350" className="w-full h-72 sm:h-80" aria-label="Connections between saved lessons">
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
                    role="button"
                    tabIndex={0}
                    aria-label={`Select lesson: ${node.title}. Outcome: ${node.outcome}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedNodeId(node.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedNodeId(node.id);
                      }
                    }}
                    onMouseEnter={() => setSelectedNodeId(node.id)}
                    className="cursor-pointer focus:outline focus:outline-2 focus:outline-[#22D3EE]"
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
            Lesson search activity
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
                    {r.storageBackend === 'hindsight_cloud' ? 'External memory' : 'Workspace memory'} · {formatRelativeTime(r.createdAt)}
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
            Saved lessons ({filteredMemories.length})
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

        {filteredMemories.length === 0 ? (
          <div className="surface-panel rounded-xl p-8 text-center">
            <p className="text-sm text-[#C7D2E0]">
              {memories.length === 0
                ? 'No lessons have been saved in this workspace yet.'
                : 'No saved lessons match this filter.'}
            </p>
            <p className="text-xs text-[#8293A8] mt-1">
              Resolve an incident or save a verified lesson to build useful history.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredMemories.map((mem) => (
              <div key={mem.id} className="surface-panel rounded-xl p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#8293A8]">
                    {mem.memoryType === 'organizational' ? 'Team guidance' : mem.memoryType}
                    {mem.isDemo ? ' · isolated demo' : ''}
                  </span>
                  <StatusText status={mem.outcome} />
                </div>
                <h3 className="text-sm font-semibold text-[#F4F7FB]">{mem.title}</h3>
                <p className="text-xs text-[#9BAEC5] leading-relaxed">{mem.content}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-800/60">
                  <span className={mem.storageBackend === 'hindsight_cloud' ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
                    {mem.storageBackend === 'hindsight_cloud' ? 'Synced externally' : 'Saved in workspace only'}
                  </span>
                  <div className="flex items-center gap-3 text-[#8293A8]">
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
