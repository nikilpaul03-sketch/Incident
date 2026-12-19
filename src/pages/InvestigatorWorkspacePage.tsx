import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BrainCircuit, Loader2, Send, Sparkles, Terminal } from 'lucide-react';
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
import { useAuth } from '../context/AuthContext.tsx';

export function InvestigatorWorkspacePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { profile } = useAuth();
  const role = profile?.membership.role ?? 'member';
  const canWrite = role === 'owner' || role === 'admin' || role === 'engineer';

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
  const [showBackdrop, setShowBackdrop] = useState(false);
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
    onSuccess: (res) => {
      setLastRecallNote(res.memoryReasoningNote || null);
      setLastRecallMeta(res.recallMeta || null);
      setRecalledList(res.recalledMemories || []);
      queryClient.invalidateQueries({ queryKey: ['incident', selectedId] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      pushToast('Investigation completed with updated hypotheses.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Investigation failed.', 'error');
    },
  });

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
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F7FB]">
            AI Investigation
          </h1>
          <p className="text-sm text-[#9BAEC5]">
            Review evidence, possible explanations, and suggested next steps.
          </p>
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
            className="px-3 py-2 min-h-[40px] rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/40 bg-[#101827] text-xs font-medium text-[#9BAEC5] hover:text-[#F4F7FB] whitespace-nowrap"
          >
            {showBackdrop ? 'Hide background animation' : 'Show background animation'}
          </button>

          <button
            type="button"
            disabled={!canWrite || !selectedId || investigateMutation.isPending}
            onClick={() => investigateMutation.mutate()}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-sm font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            {investigateMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <BrainCircuit className="w-4 h-4" />
            )}
            <span>
              {investigateMutation.isPending ? 'Investigating…' : 'Investigate incident'}
            </span>
          </button>
        </div>
      </div>

      <div className="relative z-10 surface-panel rounded-xl p-4 flex items-start gap-3" role="status" aria-live="polite">
        {isInvestigating ? (
          <Loader2 className="w-4 h-4 text-[#22D3EE] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
        ) : (
          <BrainCircuit className="w-4 h-4 text-[#22D3EE] shrink-0 mt-0.5" aria-hidden="true" />
        )}
        <div>
          <p className="text-sm font-medium text-[#E8EEF6]">
            {investigateMutation.isPending
              ? 'Reviewing the report and searching available past lessons…'
              : chatMutation.isPending
                ? 'Preparing an answer from the incident and available history…'
                : hasExistingResults
                  ? 'Latest investigation results are ready to review.'
                  : 'Run an investigation to compare the report with available evidence and past lessons.'}
          </p>
          <p className="text-xs text-[#8293A8] mt-1">
            AI findings are suggestions. Confirm the evidence and approve any action before it is taken.
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="relative z-10 surface-panel rounded-xl p-10 text-center text-sm text-[#9BAEC5]" role="status" aria-busy="true">
          Loading incident…
        </div>
      ) : !incident ? (
        <div className="relative z-10 surface-panel rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-[#C7D2E0]">There are no incidents to investigate yet.</p>
          <Link to="/app/incidents?create=1" className="inline-flex text-sm text-[#22D3EE] hover:text-cyan-200">
            Report an incident
          </Link>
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
                  Affected service:{' '}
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
                  <span>Technical evidence</span>
                </h3>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {logs.length} source{logs.length === 1 ? '' : 's'}
                </span>
              </div>
              {logs.length === 0 ? (
                <p className="text-sm text-[#9BAEC5]">No logs have been added to this incident.</p>
              ) : (
                <details>
                  <summary className="cursor-pointer text-sm text-[#22D3EE]">View technical logs</summary>
                  <div className="mt-3 space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {logs.map((l: { id: number; source: string; logLevel: string; rawContent: string }) => (
                      <div key={l.id} className="surface-recessed rounded-lg p-3 space-y-1">
                        <p className="font-mono text-xs text-[#8293A8]">{l.source} · {l.logLevel}</p>
                        <pre className="font-mono text-xs text-[#F4F7FB] whitespace-pre-wrap break-words leading-relaxed">
                          {l.rawContent}
                        </pre>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>

            <div className="surface-panel rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                  Similar past lessons
                </h3>
                {lastRecallMeta && (
                  <span
                    className={`text-xs ${
                      lastRecallMeta.externalRecallUsed ? 'text-[#34D399]' : 'text-[#FBBF24]'
                    }`}
                  >
                    {lastRecallMeta.externalRecallUsed
                      ? `External memory · ${lastRecallMeta.externalRecallResultsCount} matches`
                      : 'Workspace memory fallback'}
                  </span>
                )}
              </div>
              {recalledList.length > 0 ? (
                <div className="space-y-2.5">
                  {recalledList.map((m) => (
                    <div key={m.memoryId} className="surface-recessed rounded-lg p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-[#8293A8]">
                          {m.sourceIncidentId ? (
                            <Link to={`/app/incidents/${m.sourceIncidentId}`} className="text-[#22D3EE] hover:underline">
                              From incident {m.sourceIncidentId}
                            </Link>
                          ) : 'Past lesson'}
                        </span>
                        <span className="text-[#9BAEC5] tabular-nums inline-flex items-center gap-1.5">
                          <span>{m.similarityScore}% match</span>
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
                  Run an investigation to look for related incidents and lessons.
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

            {/* AI findings */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                What we discovered
              </h3>
              <p className="text-xs text-[#9BAEC5]">
                These are AI-generated possibilities, not confirmed causes. Compare each one with the evidence below.
              </p>
              {hypotheses.length === 0 ? (
                <p className="text-sm text-[#9BAEC5]">
                  No investigation findings are available yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {hypotheses.map((h) => (
                    <div key={h.id} className="surface-recessed rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-4">
                        <h4 className="text-sm font-semibold text-[#F4F7FB]">
                          #{h.rank}. {h.title}
                        </h4>
                        <span className="text-xs text-[#22D3EE] tabular-nums shrink-0">
                          AI confidence: {h.confidence}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#22D3EE]"
                          style={{ width: `${Math.max(0, Math.min(100, h.confidence))}%` }}
                        />
                      </div>
                      <p className="text-xs text-[#9BAEC5] leading-relaxed">{h.explanation}</p>
                      {h.supportingEvidenceJson.length > 0 && (
                        <div className="pt-2 border-t border-slate-800/70 space-y-1">
                          <p className="text-xs font-medium text-[#D5DEE9]">Evidence supporting this finding</p>
                          <ul className="list-disc list-inside space-y-1 text-xs text-[#9BAEC5]">
                            {h.supportingEvidenceJson.map((evidence, index) => (
                              <li key={`${h.id}-evidence-${index}`}>{evidence}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {h.uncertaintyNote && (
                        <p className="text-xs text-[#FBBF24]">
                          What remains uncertain: {h.uncertaintyNote}
                        </p>
                      )}
                      {h.supportingMemoryIdsJson.length > 0 && (
                        <Link to="/app/lessons" className="inline-flex text-xs text-[#22D3EE] hover:text-cyan-200">
                          Review related past lessons
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recommendations */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Recommended next steps
              </h3>
              <p className="text-xs text-[#9BAEC5]">
                Suggestions are not carried out automatically. A team member must approve an action first.
              </p>
              {recommendations.length === 0 ? (
                <p className="text-sm text-[#9BAEC5]">No suggested actions are available yet.</p>
              ) : (
                <div className="space-y-3">
                  {recommendations.map((rec) => (
                    <div key={rec.id} className="surface-recessed rounded-lg p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-[#F4F7FB]">{rec.title}</h4>
                          <p className="text-xs text-[#8293A8] mt-0.5">
                            Risk: {rec.riskLevel} · AI confidence: {rec.confidence}% ·{' '}
                            <StatusText status={rec.approvalStatus} />
                          </p>
                        </div>
                        {canWrite && rec.approvalStatus === 'pending_approval' && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                approveMutation.mutate({ recId: rec.id, decision: 'approved' })
                              }
                              disabled={approveMutation.isPending}
                              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399] hover:bg-[#34D399]/25 text-xs font-medium disabled:opacity-50"
                            >
                              Approve action
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                approveMutation.mutate({ recId: rec.id, decision: 'rejected' })
                              }
                              disabled={approveMutation.isPending}
                              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#F87171]/10 border border-[#F87171]/35 text-[#F87171] hover:bg-[#F87171]/20 text-xs font-medium disabled:opacity-50"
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
                      {!canWrite && rec.approvalStatus === 'pending_approval' && (
                        <p className="text-xs text-[#8293A8]">An engineer or admin must approve this action.</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Follow-up questions */}
            <div className="surface-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Ask a follow-up question
              </h3>

              <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                {chatHistory.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    Ask about the evidence, possible customer impact, or similar past lessons.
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
                        {msg.role === 'user' ? 'You' : 'Incident Intelligence AI'}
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
                  placeholder="Ask about the evidence or a possible next step…"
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
