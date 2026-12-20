import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  Copy,
  Edit3,
  FileText,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  api,
  type HypothesisRecord,
  type RecommendationRecord,
} from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import {
  SeverityIndicator,
  StatusText,
  formatRelativeTime,
} from '../components/StatusText.tsx';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read log file.'));
    reader.readAsDataURL(file);
  });
}

export function IncidentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const incidentId = Number(id);
  const queryClient = useQueryClient();
  const logFileRef = useRef<HTMLInputElement | null>(null);
  const role = profile?.membership.role ?? 'member';
  const canWrite = role === 'owner' || role === 'admin' || role === 'engineer';
  const canDelete = role === 'owner' || role === 'admin';

  const [newLog, setNewLog] = useState('');
  const [note, setNote] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [actualRootCause, setActualRootCause] = useState('');
  const [outcome, setOutcome] = useState<'worked' | 'failed' | 'partial'>('worked');
  const [recoveryMinutes, setRecoveryMinutes] = useState(15);
  const [preventiveMeasures, setPreventiveMeasures] = useState('');
  const [memoryConfirmMsg, setMemoryConfirmMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [logAnalysis, setLogAnalysis] = useState<{
    errorSignature: string;
    logLevel: string;
    detectedServices: string[];
    anomalies: string[];
    summary: string;
  } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['incident', incidentId],
    queryFn: () => api.getIncidentDetail(incidentId),
    enabled: Number.isFinite(incidentId) && incidentId > 0,
  });

  const { data: teamData } = useQuery({
    queryKey: ['team'],
    queryFn: api.getTeam,
  });

  const investigateMutation = useMutation({
    mutationFn: () => api.investigateIncident(incidentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      pushToast('AI investigation updated root cause hypotheses.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Investigation failed.', 'error'),
  });

  const updateMetaMutation = useMutation({
    mutationFn: (payload: {
      status?: string;
      severity?: string;
      title?: string;
      description?: string;
    }) => api.updateIncident(incidentId, payload),
    onSuccess: () => {
      setShowEditModal(false);
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast('Incident updated.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Update failed.', 'error'),
  });

  const assignMutation = useMutation({
    mutationFn: (userId: number) => api.assignIncident(incidentId, userId, 'responder'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      pushToast('Responder assigned.', 'success');
    },
  });

  const uploadLogMutation = useMutation({
    mutationFn: async (file: File) => {
      const contentBase64 = await fileToBase64(file);
      return api.uploadIncidentLog(incidentId, {
        filename: file.name,
        mimeType: file.type || 'text/plain',
        contentBase64,
      });
    },
    onSuccess: (res) => {
      setUploadStatus(`Uploaded ${res?.file?.safeFilename ?? 'log file'} (${res?.file?.sizeBytes ?? 0} bytes).`);
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      pushToast('Validated log file uploaded.', 'success');
    },
    onError: (err) => setUploadStatus(err instanceof Error ? err.message : 'Upload rejected.'),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteIncident(incidentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast('Incident archived.', 'info');
      navigate('/app/incidents');
    },
  });

  const analyzeLogsMutation = useMutation({
    mutationFn: (rawLogsText: string) => api.analyzeLogs(rawLogsText),
    onSuccess: (res) => setLogAnalysis(res),
  });

  const addLogMutation = useMutation({
    mutationFn: () =>
      api.addIncidentLog(incidentId, {
        source: 'engineer-paste',
        logLevel: 'ERROR',
        rawContent: newLog,
      }),
    onSuccess: () => {
      setNewLog('');
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      pushToast('Log telemetry ingested (secrets redacted).', 'success');
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: () => api.addIncidentNote(incidentId, note),
    onSuccess: () => {
      setNote('');
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      pushToast('Note added to timeline.', 'success');
    },
  });

  const approveMutation = useMutation({
    mutationFn: ({ recId, decision }: { recId: number; decision: 'approved' | 'rejected' }) =>
      api.approveRecommendation(recId, decision),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      pushToast(`Remediation plan ${vars.decision}.`, 'success');
    },
  });

  const resolveMutation = useMutation({
    mutationFn: () =>
      api.resolveIncident(incidentId, {
        actionTaken,
        outcome,
        recoveryMinutes,
        actualRootCause,
        sideEffects: 'None observed',
        preventiveMeasures,
        rating: outcome === 'worked' ? 'helpful' : 'partially_helpful',
      }),
    onSuccess: (res) => {
      const conf = res.memoryConfirmation;
      if (conf?.externalSynced) {
        setMemoryConfirmMsg(
          `Saved to Past Lessons and synced with the external memory service (lesson #${conf.memory?.id}).`,
        );
      } else {
        setMemoryConfirmMsg(
          `Saved to workspace Past Lessons (lesson #${conf?.memory?.id}). External memory sync was not confirmed.`,
        );
      }
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      queryClient.invalidateQueries({ queryKey: ['memory-status'] });
      pushToast('Resolution recorded and retained.', 'success');
    },
  });

  const postmortemMutation = useMutation({
    mutationFn: () => api.generatePostmortem(incidentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incident', incidentId] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      pushToast('Postmortem generated.', 'success');
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 w-80 rounded-lg bg-[#111C2C]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 h-96 rounded-xl bg-[#111C2C]" />
          <div className="lg:col-span-7 h-96 rounded-xl bg-[#111C2C]" />
        </div>
      </div>
    );
  }

  if (error || !data?.incident) {
    return (
      <div className="p-6 rounded-xl bg-red-950/30 border border-red-500/35 text-sm text-red-200">
        {error instanceof Error ? error.message : 'Incident not found.'}
      </div>
    );
  }

  const {
    incident,
    logs,
    events,
    hypotheses,
    recommendations,
    resolutionAttempts,
    postmortem,
    retrievals = [],
  } = data;

  const copyLogs = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast('Log snippet copied.', 'info');
    } catch {
      pushToast('Clipboard unavailable in this browser context.', 'error');
    }
  };

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="surface-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-start justify-between gap-5">
        <div className="space-y-2.5 min-w-0">
          <Link
            to="/app/incidents"
            className="inline-flex items-center gap-1.5 text-xs text-[#9BAEC5] hover:text-[#F4F7FB]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Incidents</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-sm text-[#22D3EE]">{incident.incidentKey}</span>
            <span className="text-[#334155]">·</span>
            <SeverityIndicator severity={incident.severity} />
            <span className="text-[#334155]">·</span>
            <StatusText status={incident.status} />
            <span className="text-[#334155]">·</span>
            <span className="font-mono text-xs text-[#9BAEC5]">
              {incident.affectedServicesJson.join(', ') || 'Unspecified service'}
            </span>
          </div>
          <h1 id="incident-overview" className="font-display text-2xl font-semibold text-[#F4F7FB]">{incident.title}</h1>
          <p className="text-sm text-[#9BAEC5] max-w-3xl leading-relaxed">
            {incident.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Incident status"
            value={incident.status}
            disabled={!canWrite || updateMetaMutation.isPending}
            onChange={(e) => updateMetaMutation.mutate({ status: e.target.value })}
            className="px-2.5 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] disabled:opacity-60"
          >
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="mitigated">Mitigated</option>
            <option value="resolved">Resolved</option>
          </select>

          <select
            aria-label="Incident severity"
            value={incident.severity}
            disabled={!canWrite || updateMetaMutation.isPending}
            onChange={(e) => updateMetaMutation.mutate({ severity: e.target.value })}
            className="px-2.5 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] disabled:opacity-60"
          >
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Assigned responder"
            value={incident.assigneeUserId ?? ''}
            disabled={!canWrite || assignMutation.isPending}
            onChange={(e) => {
              const uid = Number(e.target.value);
              if (uid > 0) assignMutation.mutate(uid);
            }}
            className="px-2.5 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] disabled:opacity-60"
          >
            <option value="">Unassigned</option>
            {(teamData?.members ?? []).map((m: { userId: number; displayName: string }) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName}
              </option>
            ))}
          </select>

          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setEditTitle(incident.title);
                setEditDesc(incident.description);
                setShowEditModal(true);
              }}
              aria-label="Edit incident"
              className="p-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/50 text-[#9BAEC5] hover:text-[#22D3EE] cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
            </button>
          )}

          {canWrite && (
            <button
              type="button"
              onClick={() => investigateMutation.mutate()}
              disabled={investigateMutation.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <BrainCircuit className="w-4 h-4" />
              <span>
                {investigateMutation.isPending ? 'Investigating…' : 'Run AI Investigation'}
              </span>
            </button>
          )}

          <Link
            to={`/app/investigation?incidentId=${incident.id}`}
            className="px-3.5 py-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/40 text-xs font-medium text-[#F4F7FB]"
          >
            Open investigation
          </Link>

          {canDelete && (confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
                className="px-3 py-2 rounded-lg bg-[#F87171]/20 border border-[#F87171]/50 text-[#F87171] text-xs font-medium cursor-pointer"
              >
                {deleteMutation.isPending ? 'Archiving...' : 'Confirm Archive'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-2 text-xs text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Archive incident"
              className="p-2 rounded-lg border border-slate-700/80 hover:border-[#F87171]/50 text-[#9BAEC5] hover:text-[#F87171] cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          ))}
        </div>
      </div>

      <nav aria-label="Incident sections" className="flex gap-2 overflow-x-auto pb-1">
        {[
          ['incident-overview', 'Overview'],
          ['incident-investigation', 'AI investigation'],
          ['incident-evidence', 'Evidence'],
          ['incident-resolution', 'Resolution'],
        ].map(([target, label]) => (
          <a
            key={target}
            href={`#${target}`}
            className="shrink-0 rounded-full border border-slate-700/80 px-3 py-2 text-sm text-[#C7D2E0] hover:border-[#22D3EE]/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
          >
            {label}
          </a>
        ))}
      </nav>

      {/* Main Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Error Logs + Timeline */}
        <div className="lg:col-span-5 space-y-5">
          <div id="incident-evidence" className="surface-panel rounded-xl p-5 space-y-4 scroll-mt-20">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB] inline-flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#22D3EE]" />
                <span>Evidence and logs</span>
              </h2>
              {logs.length > 0 && (
                <button
                  type="button"
                  disabled={analyzeLogsMutation.isPending}
                  onClick={() =>
                    analyzeLogsMutation.mutate(
                      logs.map((l: { rawContent: string }) => l.rawContent).join('\n\n'),
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#22D3EE]/35 text-[#22D3EE] hover:bg-[#22D3EE]/10 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{analyzeLogsMutation.isPending ? 'Analyzing...' : 'Analyze Logs'}</span>
                </button>
              )}
            </div>

            {logAnalysis && (
              <div className="surface-recessed border border-[#22D3EE]/30 rounded-lg p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="text-[#22D3EE]">{logAnalysis.errorSignature}</span>
                  <span className="text-[#9BAEC5]">{logAnalysis.logLevel}</span>
                </div>
                <p className="text-[#F4F7FB] leading-relaxed">{logAnalysis.summary}</p>
                {logAnalysis.anomalies.length > 0 && (
                  <p className="text-[#FBBF24] text-[11px]">
                    Anomalies: {logAnalysis.anomalies.join(' · ')}
                  </p>
                )}
              </div>
            )}

            {logs.length === 0 ? (
              <p className="text-sm text-[#9BAEC5]">No logs have been added to this incident.</p>
            ) : (
              <details>
                <summary className="cursor-pointer text-sm text-[#22D3EE]">
                  View technical logs ({logs.length})
                </summary>
                <div className="mt-3 space-y-3 max-h-80 overflow-y-auto pr-1">
                  {logs.map((l: { id: number; source: string; logLevel: string; rawContent: string; ingestedAt: string }) => (
                    <div key={l.id} className="surface-recessed rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs text-[#8293A8]">
                        <span>{l.source} · {l.logLevel}</span>
                        <div className="flex items-center gap-2">
                          <span>{formatRelativeTime(l.ingestedAt)}</span>
                          <button
                            type="button"
                            onClick={() => void copyLogs(l.rawContent)}
                            aria-label="Copy log snippet"
                            className="text-[#8293A8] hover:text-[#22D3EE]"
                          >
                            <Copy className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <pre className="text-xs font-mono text-[#F4F7FB] whitespace-pre-wrap break-words leading-relaxed">
                        {l.rawContent}
                      </pre>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {canWrite && (
              <div className="space-y-2 pt-3 border-t border-slate-800/70">
                <textarea
                  rows={2}
                  value={newLog}
                  onChange={(e) => setNewLog(e.target.value)}
                  placeholder="Append additional error logs (secrets are automatically redacted)..."
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#F4F7FB]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!newLog.trim() || addLogMutation.isPending}
                    onClick={() => addLogMutation.mutate()}
                    className="px-3 py-1.5 rounded-lg bg-[#142033] hover:bg-slate-700 text-xs text-[#F4F7FB] cursor-pointer disabled:opacity-50"
                  >
                    Add logs
                  </button>
                  <input
                    ref={logFileRef}
                    type="file"
                    accept=".log,.txt,.json,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        uploadLogMutation.mutate(file);
                        e.target.value = '';
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadLogMutation.isPending}
                    onClick={() => logFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/50 text-xs text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3 h-3" />
                    <span>{uploadLogMutation.isPending ? 'Validating...' : 'Upload Log File'}</span>
                  </button>
                </div>
                {uploadStatus && (
                  <p className="text-[11px] font-mono text-[#22D3EE]">{uploadStatus}</p>
                )}
              </div>
            )}
          </div>

          <div className="surface-panel rounded-xl p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Updates and notes
            </h2>
            <ol className="incident-timeline space-y-3 max-h-72 overflow-y-auto pr-1">
              {events.map((ev: { id: number; actorName: string; summary: string; createdAt: string }) => (
                <li key={ev.id} className="incident-timeline-item pb-2.5 last:pb-0">
                  <p className="text-xs text-[#F4F7FB] leading-relaxed">{ev.summary}</p>
                  <p className="font-mono text-[11px] text-[#64748B] mt-1 tabular-nums">
                    {ev.actorName} · {formatRelativeTime(ev.createdAt)}
                  </p>
                </li>
              ))}
            </ol>
            {canWrite && (
              <div className="flex gap-2">
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add investigation note..."
                  className="flex-1 px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                />
                <button
                  type="button"
                  disabled={!note.trim() || addNoteMutation.isPending}
                  onClick={() => addNoteMutation.mutate()}
                  className="px-3 py-2 rounded-lg bg-[#142033] hover:bg-slate-700 text-xs text-[#F4F7FB] cursor-pointer disabled:opacity-50"
                >
                  Add Note
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Hypotheses, Recommendations, Resolution & Postmortem */}
        <div className="lg:col-span-7 space-y-5">
          <div id="incident-investigation" className="surface-panel rounded-xl p-5 space-y-4 scroll-mt-20">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              What we discovered
            </h2>
            <p className="text-xs text-[#9BAEC5]">
              AI-generated possibilities, not confirmed causes. Review the evidence and uncertainty before acting.
            </p>
            {hypotheses.length === 0 ? (
              <p className="text-sm text-[#9BAEC5]">
                Run an investigation to compare this report with available evidence and past lessons.
              </p>
            ) : (
              <div className="space-y-3">
                {hypotheses.map((h: HypothesisRecord) => (
                  <div key={h.id} className="surface-recessed rounded-lg p-4 space-y-2">
                    <div className="flex items-center justify-between gap-4">
                      <h3 className="text-sm font-semibold text-[#F4F7FB]">
                        #{h.rank}. {h.title}
                      </h3>
                      <span className="text-xs text-[#22D3EE] tabular-nums shrink-0">
                        AI confidence: {h.confidence}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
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
                          {h.supportingEvidenceJson.map((evidence, index) => <li key={`${h.id}-evidence-${index}`}>{evidence}</li>)}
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
                        Review {h.supportingMemoryIdsJson.length} related past {h.supportingMemoryIdsJson.length === 1 ? 'lesson' : 'lessons'}
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}

            {retrievals.length > 0 && (
              <details className="pt-3 border-t border-slate-800/70">
                <summary className="cursor-pointer text-xs text-[#9BAEC5]">
                  Investigation history and memory search details
                </summary>
                <div className="pt-2 space-y-2">
                  {retrievals.slice(0, 3).map((ret: { id: number; storageBackend: string; reflectionSummary: string; latencyMs: number }) => (
                    <div key={ret.id} className="surface-recessed rounded-lg p-2.5 text-xs space-y-1">
                      <p className="text-[#F4F7FB]">{ret.reflectionSummary}</p>
                      <p className="text-[#8293A8]">
                        Memory source: {ret.storageBackend} · {ret.latencyMs} ms
                      </p>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          <div id="incident-recommendations" className="surface-panel rounded-xl p-5 space-y-4 scroll-mt-20">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Recommended next steps
            </h2>
            <p className="text-xs text-[#9BAEC5]">
              AI suggestions are never carried out automatically. A team member must approve an action first.
            </p>
            {recommendations.length === 0 ? (
              <p className="text-sm text-[#9BAEC5]">No suggested actions are available yet.</p>
            ) : (
              <div className="space-y-3">
                {recommendations.map((rec: RecommendationRecord) => (
                  <div key={rec.id} className="surface-recessed rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#F4F7FB]">{rec.title}</h3>
                        <p className="text-xs text-[#8293A8] mt-0.5">
                          Risk: {rec.riskLevel} · AI confidence: {rec.confidence}% ·{' '}
                          <StatusText status={rec.approvalStatus} />
                        </p>
                      </div>

                      {canWrite && rec.approvalStatus === 'pending_approval' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              approveMutation.mutate({ recId: rec.id, decision: 'approved' })
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399] text-xs font-medium hover:bg-[#34D399]/25 cursor-pointer"
                          >
                            Approve action
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              approveMutation.mutate({ recId: rec.id, decision: 'rejected' })
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#F87171]/10 border border-[#F87171]/35 text-[#F87171] text-xs font-medium cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>

                    <p className="text-xs text-[#9BAEC5]">{rec.summary}</p>

                    <ol className="list-decimal list-inside space-y-1 text-xs text-[#F4F7FB]">
                      {rec.stepsJson.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>

                    {rec.diagnosticCommandsJson.length > 0 && (
                      <details className="bg-[#0A1020] border border-slate-800/80 rounded-lg p-3">
                        <summary className="cursor-pointer text-xs text-[#9BAEC5]">
                          Advanced diagnostics (read-only; never run automatically)
                        </summary>
                        <div className="pt-2 space-y-1.5">
                          {rec.diagnosticCommandsJson.map((cmd, i) => (
                            <code key={i} className="block font-mono text-xs text-[#22D3EE] break-all">
                              {cmd}
                            </code>
                          ))}
                        </div>
                      </details>
                    )}

                    <p className="text-xs text-[#8293A8]">
                      <span className="text-[#9BAEC5] font-medium">Rollback:</span>{' '}
                      {rec.rollbackInstructions}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div id="incident-resolution" className="surface-panel rounded-xl p-5 space-y-4 scroll-mt-20">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Record resolution and save a lesson
            </h2>
            <p className="text-xs text-[#9BAEC5]">
              Record what your team confirmed and what action worked. The outcome can help with future investigations.
            </p>

            {resolutionAttempts.length > 0 && (
              <div className="space-y-2 pb-3 border-b border-slate-800/70">
                {resolutionAttempts.map((att: { id: number; outcome: string; actionTaken: string; recoveryMinutes: number }) => (
                  <div key={att.id} className="text-xs flex items-center justify-between gap-4">
                    <span className="text-[#F4F7FB] truncate">{att.actionTaken}</span>
                    <span className="font-mono text-[#9BAEC5] shrink-0 inline-flex items-center gap-1.5 tabular-nums">
                      <StatusText status={att.outcome} />
                      <span>·</span>
                      <span>{att.recoveryMinutes}m</span>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                resolveMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="resolution-outcome" className="block text-xs text-[#9BAEC5] mb-1">What was the outcome?</label>
                  <select
                    id="resolution-outcome"
                    disabled={!canWrite}
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value as 'worked' | 'failed' | 'partial')}
                    className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                  >
                    <option value="worked">Worked</option>
                    <option value="failed">Did not work</option>
                    <option value="partial">Partially helped</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="resolution-time" className="block text-xs text-[#9BAEC5] mb-1">
                    Time to resolve (minutes)
                  </label>
                  <input
                    id="resolution-time"
                    disabled={!canWrite}
                    type="number"
                    min={1}
                    value={recoveryMinutes}
                    onChange={(e) => setRecoveryMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs font-mono text-[#F4F7FB]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="resolution-cause" className="block text-xs text-[#9BAEC5] mb-1">Confirmed cause</label>
                <input
                  id="resolution-cause"
                  disabled={!canWrite}
                  required
                  value={actualRootCause}
                  onChange={(e) => setActualRootCause(e.target.value)}
                  placeholder="e.g., Unbounded connection pool without PgBouncer transaction pooling"
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                />
              </div>

              <div>
                <label htmlFor="resolution-action" className="block text-xs text-[#9BAEC5] mb-1">Resolution Action Taken</label>
                <textarea
                  id="resolution-action"
                  disabled={!canWrite}
                  required
                  rows={2}
                  value={actionTaken}
                  onChange={(e) => setActionTaken(e.target.value)}
                  placeholder="Describe exact steps taken..."
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                />
              </div>

              <div>
                <label htmlFor="preventive-measures" className="block text-xs text-[#9BAEC5] mb-1">Preventive Measures</label>
                <input
                  id="preventive-measures"
                  disabled={!canWrite}
                  value={preventiveMeasures}
                  onChange={(e) => setPreventiveMeasures(e.target.value)}
                  placeholder="e.g., Enforce idle_in_transaction_session_timeout = 30s"
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                />
              </div>

              {memoryConfirmMsg && (
                <div className="p-3 rounded-lg bg-emerald-950/35 border border-[#34D399]/35 text-xs text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>{memoryConfirmMsg}</span>
                </div>
              )}

              {canWrite && (
                <button
                  type="submit"
                  disabled={resolveMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {resolveMutation.isPending
                    ? 'Saving resolution and lesson…'
                    : 'Save resolution and lesson'}
                </button>
              )}
            </form>
          </div>

          <div className="surface-panel rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#22D3EE]" />
                <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
                  Blameless Postmortem Generator
                </h2>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => postmortemMutation.mutate()}
                  disabled={postmortemMutation.isPending}
                  className="px-3.5 py-1.5 rounded-lg border border-[#22D3EE]/40 text-[#22D3EE] hover:bg-[#22D3EE]/10 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {postmortemMutation.isPending
                    ? 'Generating...'
                    : postmortem
                      ? 'Regenerate Postmortem'
                      : 'Generate Postmortem'}
                </button>
              )}
            </div>

            {postmortem ? (
              <div className="surface-recessed rounded-lg p-4 space-y-3 text-xs text-[#9BAEC5] leading-relaxed">
                <div>
                  <p className="text-[#F4F7FB] font-medium">Executive Summary</p>
                  <p className="mt-1">{postmortem.summary}</p>
                </div>
                <div>
                  <p className="text-[#F4F7FB] font-medium">Root Cause</p>
                  <p className="mt-1">{postmortem.rootCause}</p>
                </div>
                <div>
                  <p className="text-[#F4F7FB] font-medium">Impact Analysis</p>
                  <p className="mt-1">{postmortem.impactAnalysis}</p>
                </div>
                <div>
                  <p className="text-[#F4F7FB] font-medium">Lessons Learned</p>
                  <ul className="list-disc list-inside mt-1 space-y-1">
                    {(postmortem.lessonsLearnedJson ?? []).map((l: string, idx: number) => (
                      <li key={idx}>{l}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">
                Generate a structured postmortem grounded in this incident's timeline and verified
                resolution attempts.
              </p>
            )}
          </div>
        </div>
      </div>

      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg surface-elevated rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#F4F7FB]">Edit Incident</h2>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                aria-label="Close modal"
                className="p-1 text-[#64748B] hover:text-[#F4F7FB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateMetaMutation.mutate({ title: editTitle, description: editDesc });
              }}
              className="space-y-3"
            >
              <input
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
              />
              <textarea
                required
                rows={4}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-3 py-2 text-xs text-[#9BAEC5] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateMetaMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] text-[#070B14] text-xs font-semibold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
