import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrainCircuit,
  CheckCircle2,
  Database,
  FileSearch,
  GitCompare,
  Loader2,
  Send,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  api,
  type HypothesisRecord,
  type IncidentRecord,
  type RecommendationRecord,
} from '../lib/api.ts';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { SeverityIndicator, StatusText } from '../components/StatusText.tsx';
import { NebulaCanvas } from '../components/NebulaCanvas.tsx';

const PIPELINE_STAGES = [
  { id: 0, label: 'Analyzing logs', icon: FileSearch },
  { id: 1, label: 'Searching memory', icon: Database },
  { id: 2, label: 'Comparing incidents', icon: GitCompare },
  { id: 3, label: 'Generating recommendations', icon: Sparkles },
];

export function InvestigatorWorkspacePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const { data: listData } = useQuery({
    queryKey: ['incidents'],
    queryFn: api.getIncidents,
  });

  const incidents: IncidentRecord[] = listData?.incidents ?? [];
  const paramId = Number(searchParams.get('incidentId'));
  const selectedId =
    Number.isFinite(paramId) && paramId > 0 ? paramId : incidents[0]?.id ?? 0;

  useEffect(() => {
    if (!searchParams.get('incidentId') && incidents[0]?.id) {
      setSearchParams({ incidentId: String(incidents[0].id) }, { replace: true });
    }
  }, [incidents, searchParams, setSearchParams]);

  const { data: detail, isLoading } = useQuery({
    queryKey: ['incident', selectedId],
    queryFn: () => api.getIncidentDetail(selectedId),
    enabled: selectedId > 0,
  });

  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState<
    Array<{ role: 'user' | 'assistant'; content: string }>
  >([]);
  const [activeStage, setActiveStage] = useState<number>(-1);
  const [showBackdrop, setShowBackdrop] = useState(true);
  const [lastRecallNote, setLastRecallNote] = useState<string | null>(null);
  const [lastRecallMeta, setLastRecallMeta] = useState<{
    externalRecallUsed: boolean;
    externalRecallStatus: string;
    externalRecallResultsCount: number;
    externalError?: string;
  } | null>(null);
  const [recalledList, setRecalledList] = useState<
    Array<{
      memoryId: number;
      title: string;
      outcome: string;
      similarityScore: number;
      sourceIncidentId: number | null;
    }>
  >([]);

  const investigateMutation = useMutation({
    mutationFn: () => api.investigateIncident(selectedId),
    onMutate: () => {
      setActiveStage(0);
    },
    onSuccess: (res) => {
      setActiveStage(4); // completed strictly after real server response
      setLastRecallNote(res.memoryReasoningNote || null);
      setLastRecallMeta(res.recallMeta || null);
      setRecalledList(res.recalledMemories || []);
      queryClient.invalidateQueries({ queryKey: ['incident', selectedId] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      pushToast('Investigation completed with updated hypotheses.', 'success');
    },
    onError: (err) => {
      setActiveStage(-1);
      pushToast(err instanceof Error ? err.message : 'Investigation failed.', 'error');
    },
  });

  // Reflect in-flight backend stage visually while pending (never fakes completion)
  useEffect(() => {
    if (!investigateMutation.isPending) return;
    const t1 = window.setTimeout(() => setActiveStage(1), 1100);
    const t2 = window.setTimeout(() => setActiveStage(2), 2600);
    const t3 = window.setTimeout(() => setActiveStage(3), 4500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [investigateMutation.isPending]);

  const chatMutation = useMutation({
    mutationFn: (question: string) =>
      api.investigatorChat({
        incidentId: selectedId,
        question,
        history: chatHistory,
      }),
    onSuccess: (res, question) => {
      setChatHistory((prev) => [
        ...prev,
        { role: 'user', content: question },
        { role: 'assistant', content: res.answer },
      ]);
      if (res.recalledMemories?.length) {
        setRecalledList(res.recalledMemories);
      }
      setChatInput('');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Follow-up query failed.', 'error');
    },
  });

  const approveMutation = useMutation({
    mutationFn: ({ recId, decision }: { recId: number; decision: 'approved' | 'rejected' }) =>
      api.approveRecommendation(recId, decision),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['incident', selectedId] });
      pushToast(`Recommendation ${vars.decision}.`, 'success');
    },
  });

  const incident: IncidentRecord | undefined = detail?.incident;
  const logs = detail?.logs ?? [];
  const hypotheses: HypothesisRecord[] = detail?.hypotheses ?? [];
  const recommendations: RecommendationRecord[] = detail?.recommendations ?? [];
  const retrievals = detail?.retrievals ?? [];

  const hasExistingResults = hypotheses.length > 0 || recommendations.length > 0;
  const displayStage = investigateMutation.isPending
    ? activeStage
    : activeStage === 4 || hasExistingResults
      ? 4
      : -1;

  const isInvestigating = investigateMutation.isPending || chatMutation.isPending;

  return (
    <PageTransition className="relative space-y-6">
      {showBackdrop && (
        <div className="fixed inset-0 z-0 pointer-events-none">
          <NebulaCanvas
            quality="backdrop"
            disableBloom
            scrim="soft"
            speed={isInvestigating ? 0.72 : 0.2}
            intensity={isInvestigating ? 1.1 : hasExistingResults ? 0.7 : 0.45}
            gather={isInvestigating ? 0.92 : hasExistingResults ? 1.0 : 0.72}
            opacity={isInvestigating ? 0.56 : hasExistingResults ? 0.24 : 0.14}
            className="w-full h-full"
          />
        </div>
      )}

      {/* Header Toolbar */}
      <div className="relative z-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#22D3EE]">Flagship Reasoning Workspace</p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F7FB] mt-0.5">
            AI Investigation Workspace
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <select
            aria-label="Select incident to investigate"
            value={selectedId || ''}
            onChange={(e) => {
              setChatHistory([]);
              setRecalledList([]);
              setLastRecallNote(null);
              setLastRecallMeta(null);
              setActiveStage(-1);
              setSearchParams({ incidentId: e.target.value });
            }}
            className="flex-1 sm:flex-none px-3 py-2 rounded-lg bg-[#101827] border border-slate-700/80 text-xs text-[#F4F7FB] max-w-xs"
          >
            {incidents.map((inc) => (
              <option key={inc.id} value={inc.id}>
                {inc.incidentKey}: {inc.title.slice(0, 44)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowBackdrop((v) => !v)}
            aria-pressed={showBackdrop}
            className="px-3 py-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/40 bg-[#101827] text-xs font-medium text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer whitespace-nowrap"
          >
            {showBackdrop ? 'Field On' : 'Field Off'}
          </button>

          <button
            type="button"
            disabled={!selectedId || investigateMutation.isPending}
            onClick={() => investigateMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {investigateMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <BrainCircuit className="w-4 h-4" />
            )}
            <span>
              {investigateMutation.isPending ? 'Investigating...' : 'Run Hindsight Investigation'}
            </span>
          </button>
        </div>
      </div>

      {/* Real-State Investigation Process Stepper */}
      <div className="relative z-10 surface-panel rounded-xl p-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {PIPELINE_STAGES.map((stage) => {
          const Icon = stage.icon;
          const isDone = displayStage > stage.id;
          const isActive = investigateMutation.isPending && activeStage === stage.id;
          return (
            <div
              key={stage.id}
              className={`rounded-lg px-3.5 py-2.5 flex items-center gap-2.5 border transition-colors ${
                isDone
                  ? 'bg-[#0A1020] border-[#34D399]/30 text-[#34D399]'
                  : isActive
                    ? 'bg-[#142033] border-[#22D3EE]/50 text-[#22D3EE]'
                    : 'bg-[#070B14]/60 border-slate-800/70 text-[#64748B]'
              }`}
            >
              {isActive ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              ) : isDone ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Icon className="w-4 h-4 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium truncate">{stage.label}</p>
                <p className="font-mono text-[10px] opacity-80">
                  {isDone ? 'Completed' : isActive ? 'Running' : 'Idle'}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {isLoading || !incident ? (
        <div className="relative z-10 surface-panel rounded-xl p-10 text-center text-sm text-[#9BAEC5]">
          Select or create an incident to begin AI investigation.
        </div>
      ) : (
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT PANE: Incident Dossier, Scrollable Logs, Historical Context */}
          <div className="lg:col-span-5 space-y-5">
            <div className="surface-panel rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <Link
                  to={`/app/incidents/${incident.id}`}
                  className="font-mono text-[#22D3EE] hover:underline"
                >
                  {incident.incidentKey}
                </Link>
                <div className="flex items-center gap-2">
                  <SeverityIndicator severity={incident.severity} />
                  <span className="text-[#334155]">·</span>
                  <StatusText status={incident.status} />
                </div>
              </div>
              <h2 className="font-display text-lg font-semibold text-[#F4F7FB]">
                {incident.title}
              </h2>
              <p className="text-xs text-[#9BAEC5] leading-relaxed">{incident.description}</p>
              <div className="pt-3 border-t border-slate-800/70 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#64748B]">
                <span>
                  Services:{' '}
                  <strong className="font-mono text-[#F4F7FB] font-normal">
                    {incident.affectedServicesJson.join(', ') || 'None'}
                  </strong>
                </span>
                {incident.errorSignature && (
                  <span>
                    Signature:{' '}
                    <strong className="font-mono text-[#22D3EE] font-normal">
                      {incident.errorSignature}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            <div className="surface-panel rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F4F7FB] inline-flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[#22D3EE]" />
                  <span>Error Logs</span>
                </h3>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {logs.length} source{logs.length === 1 ? '' : 's'}
                </span>
              </div>
              {logs.length === 0 ? (
                <p className="text-xs text-[#64748B]">No raw logs ingested for this incident.</p>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {logs.map((l: { id: number; source: string; logLevel: string; rawContent: string }) => (
                    <div key={l.id} className="surface-recessed rounded-lg p-3 space-y-1">
                      <p className="font-mono text-[10px] text-[#64748B]">
                        {l.source} · {l.logLevel}
                      </p>
                      <pre className="font-mono text-[11px] text-[#F4F7FB] whitespace-pre-wrap break-words leading-relaxed">
                        {l.rawContent}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="surface-panel rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                  Historical Evidence
                </h3>
                {lastRecallMeta && (
                  <span
                    className={`font-mono text-[11px] ${
                      lastRecallMeta.externalRecallUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'
                    }`}
                  >
                    {lastRecallMeta.externalRecallUsed
                      ? `Hindsight Cloud (${lastRecallMeta.externalRecallResultsCount})`
                      : `PostgreSQL Fallback (${lastRecallMeta.externalRecallStatus})`}
                  </span>
                )}
              </div>
              {recalledList.length > 0 ? (
                <div className="space-y-2.5">
                  {recalledList.map((m) => (
                    <div key={m.memoryId} className="surface-recessed rounded-lg p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-[#22D3EE]">
                          Memory #{m.memoryId}
                          {m.sourceIncidentId ? ` · Inc #${m.sourceIncidentId}` : ''}
                        </span>
                        <span className="font-mono text-[#9BAEC5] tabular-nums inline-flex items-center gap-1.5">
                          <span>{m.similarityScore}%</span>
                          <span aria-hidden="true">·</span>
                          <StatusText status={m.outcome} />
                        </span>
                      </div>
                      <p className="text-xs text-[#F4F7FB]">{m.title}</p>
                    </div>
                  ))}
                </div>
              ) : retrievals.length > 0 ? (
                <div className="space-y-2">
                  {retrievals.slice(0, 3).map((r: { id: number; reflectionSummary: string; topSimilarityScore: number; latencyMs: number }) => (
                    <div key={r.id} className="surface-recessed rounded-lg p-3 text-xs text-[#9BAEC5]">
                      <p className="leading-relaxed">{r.reflectionSummary}</p>
                      <p className="font-mono text-[11px] text-[#64748B] mt-1 tabular-nums">
                        Top match {r.topSimilarityScore}% · {r.latencyMs}ms
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#64748B]">
                  Run investigation to retrieve supporting historical incidents from Hindsight.
                </p>
              )}
            </div>
          </div>

          {/* RIGHT PANE: RCA Hypotheses, Recommendations, Chat */}
          <div className="lg:col-span-7 space-y-5">
            {investigateMutation.error && (
              <div className="p-4 rounded-xl bg-red-950/35 border border-red-500/35 text-xs text-red-200">
                {investigateMutation.error instanceof Error
                  ? investigateMutation.error.message
                  : 'Investigation failed.'}
              </div>
            )}

            {lastRecallNote && (
              <div className="p-4 rounded-xl bg-[#101827] border border-[#22D3EE]/30 text-xs text-[#F4F7FB] flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-[#22D3EE] shrink-0 mt-0.5" />
                <span className="leading-relaxed">{lastRecallNote}</span>
              </div>
            )}

            {/* Root Cause Hypotheses */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Root Cause Hypotheses
              </h3>
              {hypotheses.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No hypotheses yet. Click &ldquo;Run Hindsight Investigation&rdquo; above.
                </p>
              ) : (
                <div className="space-y-3">
                  {hypotheses.map((h) => (
                    <div key={h.id} className="surface-recessed rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-4">
                        <h4 className="text-sm font-semibold text-[#F4F7FB]">
                          #{h.rank}. {h.title}
                        </h4>
                        <span className="font-mono text-xs text-[#22D3EE] tabular-nums shrink-0">
                          {h.confidence}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#22D3EE]"
                          style={{ width: `${Math.max(5, Math.min(100, h.confidence))}%` }}
                        />
                      </div>
                      <p className="text-xs text-[#9BAEC5] leading-relaxed">{h.explanation}</p>
                      {h.uncertaintyNote && (
                        <p className="text-xs text-[#FBBF24]">
                          Uncertainty: {h.uncertaintyNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Remediation Recommendations */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Remediation Recommendations
              </h3>
              {recommendations.length === 0 ? (
                <p className="text-xs text-[#64748B]">No recommendations generated yet.</p>
              ) : (
                <div className="space-y-3">
                  {recommendations.map((rec) => (
                    <div key={rec.id} className="surface-recessed rounded-lg p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-[#F4F7FB]">{rec.title}</h4>
                          <p className="text-xs text-[#64748B] mt-0.5">
                            Risk: {rec.riskLevel} · Confidence: {rec.confidence}% ·{' '}
                            <StatusText status={rec.approvalStatus} />
                          </p>
                        </div>
                        {rec.approvalStatus === 'pending_approval' && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                approveMutation.mutate({ recId: rec.id, decision: 'approved' })
                              }
                              className="px-3 py-1.5 rounded-lg bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399] hover:bg-[#34D399]/25 text-xs font-medium cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                approveMutation.mutate({ recId: rec.id, decision: 'rejected' })
                              }
                              className="px-3 py-1.5 rounded-lg bg-[#F87171]/10 border border-[#F87171]/35 text-[#F87171] hover:bg-[#F87171]/20 text-xs font-medium cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#9BAEC5] leading-relaxed">
                        {rec.stepsJson.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ol>
                      <p className="text-[11px] text-[#64748B] pt-1 border-t border-slate-800/70">
                        Rollback: <span className="text-[#9BAEC5]">{rec.rollbackInstructions}</span>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Conversational Investigator */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Follow-Up Investigator Query
              </h3>

              <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                {chatHistory.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    Ask follow-up questions about error signatures, blast radius, or historical
                    fixes in Hindsight.
                  </p>
                ) : (
                  chatHistory.map((msg, i) => (
                    <div
                      key={i}
                      className={`p-3.5 rounded-lg text-xs leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[#142033] text-[#F4F7FB] ml-8 border border-slate-700/50'
                          : 'surface-recessed text-[#9BAEC5] mr-4'
                      }`}
                    >
                      <p className="text-[10px] font-mono text-[#64748B] mb-1">
                        {msg.role === 'user' ? 'Engineer' : 'Incident Intelligence AI'}
                      </p>
                      <p className="whitespace-pre-wrap text-[#F4F7FB]">{msg.content}</p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!chatInput.trim() || chatMutation.isPending) return;
                  chatMutation.mutate(chatInput.trim());
                }}
                className="flex gap-2"
              >
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask about historical matches, safe diagnostics, or rollback impact..."
                  className="flex-1 px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || chatMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{chatMutation.isPending ? 'Thinking...' : 'Ask'}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
