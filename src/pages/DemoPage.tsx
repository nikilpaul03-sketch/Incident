import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Play, RotateCcw, Sparkles } from 'lucide-react';
import { api } from '../lib/api.ts';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { StatusText } from '../components/StatusText.tsx';
import { NebulaCanvas } from '../components/NebulaCanvas.tsx';

export function DemoPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [lastReflection, setLastReflection] = useState<{
    reflectionSummary: string;
    recommendedApproach: string;
    avoidApproaches: string[];
  } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['demo'],
    queryFn: api.getDemoState,
  });

  const runStepMutation = useMutation({
    mutationFn: (step: number) => api.runDemoStep(step),
    onSuccess: (res, step) => {
      if (res.reflection?.reflection) {
        setLastReflection(res.reflection.reflection);
      }
      queryClient.invalidateQueries({ queryKey: ['demo'] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      pushToast(`Interaction ${step} executed against Hindsight sandbox.`, 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Demo step failed.', 'error'),
  });

  const resetMutation = useMutation({
    mutationFn: api.resetDemo,
    onSuccess: () => {
      setLastReflection(null);
      queryClient.invalidateQueries({ queryKey: ['demo'] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      pushToast('Demo sandbox reset.', 'info');
    },
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-12 w-80 rounded-lg bg-[#111C2C]" />
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-28 rounded-xl bg-[#111C2C]" />
          ))}
        </div>
      </div>
    );
  }

  const interactions: Array<{
    step: number;
    label: string;
    summary: string;
  }> = data.interactions ?? [];
  const completedSteps: number[] = data.completedSteps ?? [];
  const demoIncidents = data.incidents ?? [];
  const demoMemories = data.memories ?? [];
  const demoRetrievals = data.retrievals ?? [];

  const nextStep = [1, 2, 3, 4, 5].find((s) => !completedSteps.includes(s)) ?? null;

  const progressionData = demoIncidents.map(
    (
      inc: {
        incidentKey: string;
        recommendations?: Array<{ confidence: number }>;
        hypotheses?: Array<{ confidence: number }>;
      },
      idx: number,
    ) => ({
      interaction: inc.incidentKey,
      confidence:
        inc.recommendations?.[0]?.confidence ??
        inc.hypotheses?.[0]?.confidence ??
        45,
      memoriesAvailable: demoRetrievals[idx]?.recalledMemoryIdsJson?.length ?? 0,
    }),
  );

  const firstIncident = demoIncidents[0];
  const latestIncident = demoIncidents[demoIncidents.length - 1];

  const stageCount = completedSteps.length;
  const gatherProgress = Math.min(1, 0.24 + (stageCount / 5) * 0.76);
  const flowSpeed = runStepMutation.isPending ? 0.85 : 0.22 + stageCount * 0.06;
  const fieldIntensity =
    (runStepMutation.isPending ? 1.18 : 0.62 + stageCount * 0.1);
  const latestConfidence =
    latestIncident?.recommendations?.[0]?.confidence ??
    latestIncident?.hypotheses?.[0]?.confidence ??
    null;

  return (
    <PageTransition className="space-y-6">
      {/* Nebula Learning Progression Viewport driven by real demo state */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-800/80 bg-[#070B14] min-h-[210px]">
        <NebulaCanvas
          quality="progress"
          scrim="hero"
          gather={gatherProgress}
          speed={flowSpeed}
          intensity={fieldIntensity}
          opacity={stageCount === 0 && !runStepMutation.isPending ? 0.62 : 0.94}
          cameraDistance={4.1}
          className="absolute inset-0 z-0"
        />

        <div className="relative z-10 p-6 flex flex-wrap items-end justify-between gap-6 min-h-[210px]">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-[#22D3EE]">Interactive Hindsight Sandbox</p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F7FB] mt-0.5">
              Watch Your AI Get Smarter
            </h1>
            <p className="text-sm text-[#9BAEC5] mt-1.5 leading-relaxed">
              Run five sequential database incidents against an isolated, resettable Hindsight memory
              bank backed by real embeddings and Cloud SQL PostgreSQL.
            </p>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-4">
            <div className="flex items-center gap-5 text-xs font-mono">
              <div>
                <p className="text-[10px] text-[#64748B] uppercase tracking-wider">Convergence</p>
                <p className="text-[#F4F7FB] tabular-nums mt-0.5">{stageCount} / 5 Stages</p>
              </div>
              <div>
                <p className="text-[10px] text-[#64748B] uppercase tracking-wider">Retained</p>
                <p className="text-[#22D3EE] tabular-nums mt-0.5">{demoMemories.length} Memories</p>
              </div>
              <div>
                <p className="text-[10px] text-[#64748B] uppercase tracking-wider">Confidence</p>
                <p className="text-[#34D399] tabular-nums mt-0.5">
                  {latestConfidence !== null ? `${latestConfidence}%` : '—'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => resetMutation.mutate()}
                disabled={resetMutation.isPending}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 bg-[#0A1020]/80 hover:border-[#22D3EE]/40 text-xs font-medium text-[#F4F7FB] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{resetMutation.isPending ? 'Resetting...' : 'Reset Sandbox'}</span>
              </button>

              {nextStep && (
                <button
                  type="button"
                  onClick={() => runStepMutation.mutate(nextStep)}
                  disabled={runStepMutation.isPending}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {runStepMutation.isPending
                      ? `Running Interaction ${nextStep}...`
                      : `Run Interaction ${nextStep}`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {runStepMutation.error && (
        <div className="p-4 rounded-xl bg-red-950/35 border border-red-500/35 text-xs text-red-200">
          {runStepMutation.error instanceof Error
            ? runStepMutation.error.message
            : 'Demo interaction failed'}
        </div>
      )}

      {/* 5-Stage Visual Progression Timeline */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
        {interactions.map((item) => {
          const isDone = completedSteps.includes(item.step);
          const isNext = nextStep === item.step;
          return (
            <button
              key={item.step}
              type="button"
              disabled={isDone || runStepMutation.isPending}
              onClick={() => runStepMutation.mutate(item.step)}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer disabled:cursor-default ${
                isDone
                  ? 'bg-[#101827] border-[#34D399]/40'
                  : isNext
                    ? 'bg-[#142033] border-[#22D3EE]/55 hover:border-[#22D3EE]'
                    : 'bg-[#111C2C] border-slate-800/70 opacity-75'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-mono">
                <span className={isDone ? 'text-[#34D399]' : 'text-[#22D3EE]'}>
                  Stage 0{item.step}
                </span>
                {isDone ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399]" />
                ) : (
                  <span className="text-[#64748B]">{isNext ? 'Next' : 'Queued'}</span>
                )}
              </div>
              <p className="text-xs font-semibold text-[#F4F7FB] mt-2 leading-snug">{item.label}</p>
              <p className="text-[11px] text-[#9BAEC5] mt-1.5 leading-relaxed">{item.summary}</p>
            </button>
          );
        })}
      </div>

      {/* Confidence Progression & Before/After Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 surface-panel rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Confidence Progression
          </h2>
          {progressionData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-[#64748B] text-center px-4">
              Run Interaction 1 to start plotting real recommendation confidence.
            </div>
          ) : (
            <div className="h-56 min-h-[224px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                <AreaChart data={progressionData}>
                  <defs>
                    <linearGradient id="demoConf" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#22D3EE" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#22D3EE" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="interaction" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis domain={[0, 100]} stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0A1020',
                      borderColor: 'rgba(148,163,184,0.2)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F4F7FB',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="confidence"
                    name="Top Confidence %"
                    stroke="#22D3EE"
                    strokeWidth={2}
                    fill="url(#demoConf)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 surface-panel rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Before vs. After Hindsight Memory
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="surface-recessed rounded-xl p-4 space-y-2">
              <p className="font-mono text-xs text-[#9BAEC5]">
                Before Memory (Interaction 1 · Cold Start)
              </p>
              {firstIncident ? (
                <>
                  <p className="text-xs font-semibold text-[#F4F7FB]">{firstIncident.title}</p>
                  <p className="font-mono text-xs text-[#FBBF24] tabular-nums">
                    Top Recommendation: {firstIncident.recommendations?.[0]?.confidence ?? 45}%
                  </p>
                  <p className="text-xs text-[#9BAEC5] leading-relaxed">
                    {firstIncident.recommendations?.[0]?.summary ?? 'No recommendation'}
                  </p>
                </>
              ) : (
                <p className="text-xs text-[#64748B]">Not executed yet.</p>
              )}
            </div>

            <div className="surface-recessed border border-[#22D3EE]/35 rounded-xl p-4 space-y-2">
              <p className="font-mono text-xs text-[#22D3EE]">
                Latest Memory-Informed Investigation
              </p>
              {latestIncident && demoIncidents.length > 1 ? (
                <>
                  <p className="text-xs font-semibold text-[#F4F7FB]">{latestIncident.title}</p>
                  <p className="font-mono text-xs text-[#34D399] tabular-nums">
                    Top Recommendation: {latestIncident.recommendations?.[0]?.confidence ?? 85}%
                  </p>
                  <p className="text-xs text-[#F4F7FB] leading-relaxed">
                    {latestIncident.recommendations?.[0]?.summary ?? 'No recommendation'}
                  </p>
                </>
              ) : (
                <p className="text-xs text-[#64748B]">
                  Progress through Interactions 2–5 to compare memory-informed adaptation.
                </p>
              )}
            </div>
          </div>

          {lastReflection && (
            <div className="p-4 rounded-xl bg-[#101827] border border-[#22D3EE]/30 space-y-1.5 text-xs">
              <p className="font-medium text-[#22D3EE] inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Interaction 5 Hindsight Reflection</span>
              </p>
              <p className="text-[#F4F7FB] leading-relaxed">{lastReflection.reflectionSummary}</p>
              <p className="text-[#34D399]">
                Recommended: {lastReflection.recommendedApproach}
              </p>
              {lastReflection.avoidApproaches.length > 0 && (
                <p className="text-[#F87171]">
                  Warned Against: {lastReflection.avoidApproaches.join('; ')}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Retained Evidence & Retrieval Trace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 surface-panel rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Sandbox Memories Retained
            </h2>
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              {demoMemories.length} entries
            </span>
          </div>
          {demoMemories.length === 0 ? (
            <p className="text-xs text-[#64748B]">
              Sandbox memory bank is empty. Run Interaction 1 to retain the first observation.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {demoMemories.map((m: { id: number; memoryType: string; title: string; content: string; outcome: string; confidence: number }) => (
                <div key={m.id} className="surface-recessed rounded-lg p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[#22D3EE]">
                      #{m.id} · {m.memoryType}
                    </span>
                    <span className="font-mono text-[#9BAEC5] tabular-nums inline-flex items-center gap-1.5">
                      <StatusText status={m.outcome} />
                      <span>·</span>
                      <span>{m.confidence}%</span>
                    </span>
                  </div>
                  <p className="font-medium text-[#F4F7FB]">{m.title}</p>
                  <p className="text-[#9BAEC5]">{m.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 surface-panel rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Retrieval Trace Log
            </h2>
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              {demoRetrievals.length} queries
            </span>
          </div>
          {demoRetrievals.length === 0 ? (
            <p className="text-xs text-[#64748B]">No retrievals executed yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {demoRetrievals.map((r: { id: number; queryText: string; recalledMemoryIdsJson: number[]; topSimilarityScore: number; latencyMs: number }) => (
                <div key={r.id} className="surface-recessed rounded-lg p-3 space-y-1 text-xs">
                  <p className="text-[#F4F7FB] truncate">{r.queryText}</p>
                  <p className="font-mono text-[11px] text-[#22D3EE] tabular-nums">
                    Recalled: {r.recalledMemoryIdsJson.length ? r.recalledMemoryIdsJson.map((id) => `#${id}`).join(', ') : 'None'} · Top {r.topSimilarityScore}% · {r.latencyMs}ms
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </PageTransition>
  );
}
