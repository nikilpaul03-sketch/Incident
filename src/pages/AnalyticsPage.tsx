import { useQueries, useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Brain, Clock, ShieldCheck, Layers } from 'lucide-react';
import { api, type IncidentRecord, type HypothesisRecord, type RecommendationRecord } from '../lib/api.ts';
import { PageTransition } from '../components/PageTransition.tsx';
import { SeverityIndicator, StatusText, formatRelativeTime } from '../components/StatusText.tsx';
import { Link } from 'react-router-dom';

interface AnalyticsResponse {
  severityCounts: Array<{ severity: string; count: number }>;
  categoryDistribution: Array<{ category: string; count: number }>;
  serviceReliability: Array<{
    service: string;
    tier: string;
    healthStatus: string;
    incidentsCount: number;
    avgMttrMinutes: number;
  }>;
  outcomeStats: Array<{ outcome: string; count: number }>;
  timelineTrend: Array<{
    index: number;
    key: string;
    mttrMinutes: number;
    severityWeight: number;
  }>;
  totalMemories: number;
}

const SEVERITY_COLORS: Record<string, string> = {
  critical: '#F87171',
  high: '#FBBF24',
  medium: '#22D3EE',
  low: '#64748B',
};

const OUTCOME_COLORS: Record<string, string> = {
  Worked: '#34D399',
  Failed: '#F87171',
  Partial: '#FBBF24',
};

function AnalyticsSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-9 w-72 rounded-lg bg-[#111C2C]" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="h-80 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        <div className="h-80 rounded-xl bg-[#111C2C] border border-slate-800/60" />
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const { data, isLoading, error, refetch } = useQuery<AnalyticsResponse>({
    queryKey: ['analytics'],
    queryFn: api.getAnalyticsOverview,
  });
  const incidentsQuery = useQuery({
    queryKey: ['incidents'],
    queryFn: api.getIncidents,
    staleTime: 15_000,
  });
  const recentIncidents = [...(incidentsQuery.data?.incidents ?? [])]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5);
  const investigationQueries = useQueries({
    queries: recentIncidents.map((incident) => ({
      queryKey: ['incident', incident.id],
      queryFn: () => api.getIncidentDetail(incident.id),
    })),
  });

  if (isLoading) {
    return <AnalyticsSkeleton />;
  }
  if (error || !data) {
    return (
      <div className="p-5 rounded-xl bg-red-950/30 border border-red-500/35 text-sm text-red-200" role="alert">
        {error instanceof Error ? error.message : 'Reports could not be loaded.'}
        <button type="button" onClick={() => void refetch()} className="ml-3 text-[#22D3EE] underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }

  const totalIncidents = (data.severityCounts ?? []).reduce((sum, s) => sum + s.count, 0);
  const resolvedWithMttr = (data.timelineTrend ?? []).filter((t) => t.mttrMinutes > 0);
  const avgMttr =
    resolvedWithMttr.length > 0
      ? Math.round(
          resolvedWithMttr.reduce((sum, t) => sum + t.mttrMinutes, 0) / resolvedWithMttr.length,
        )
      : 0;

  const workedCount = (data.outcomeStats ?? []).find((o) => o.outcome === 'Worked')?.count ?? 0;
  const totalOutcomes = (data.outcomeStats ?? []).reduce((sum, o) => sum + o.count, 0);
  const successRate = totalOutcomes > 0 ? Math.round((workedCount / totalOutcomes) * 100) : null;
  const maxServiceIncidents = Math.max(
    1,
    ...(data.serviceReliability ?? []).map((s) => s.incidentsCount),
  );

  return (
    <PageTransition className="space-y-8">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F7FB]">
          Reports
        </h1>
        <p className="text-sm text-[#9BAEC5] mt-1">
          Incident trends, resolution outcomes, and service reliability from your workspace data.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Incidents reported</span>
            <Activity className="w-4 h-4 text-[#22D3EE]" />
          </div>
          <p className="font-display text-2xl font-bold text-[#F4F7FB] tabular-nums">
            {totalIncidents}
          </p>
          <p className="font-mono text-[11px] text-[#64748B]">
            {(data.serviceReliability ?? []).length} services tracked
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Average time to resolve</span>
            <Clock className="w-4 h-4 text-[#2DD4BF]" />
          </div>
          <p className="font-display text-2xl font-bold text-[#F4F7FB] tabular-nums">
            {avgMttr > 0 ? `${avgMttr}m` : '—'}
          </p>
          <p className="font-mono text-[11px] text-[#64748B]">
            {resolvedWithMttr.length} resolved incidents with timing
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Successful outcomes</span>
            <ShieldCheck className="w-4 h-4 text-[#34D399]" />
          </div>
          <p className="font-display text-2xl font-bold text-[#F4F7FB] tabular-nums">
            {successRate !== null ? `${successRate}%` : '—'}
          </p>
          <p className="font-mono text-[11px] text-[#64748B]">
            {workedCount} of {totalOutcomes} recorded attempts worked
          </p>
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Lessons saved</span>
            <Brain className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <p className="font-display text-2xl font-bold text-[#F4F7FB] tabular-nums">
            {data.totalMemories ?? 0}
          </p>
          <p className="font-mono text-[11px] text-[#64748B]">
            {(data.categoryDistribution ?? []).length} categories represented
          </p>
        </div>
      </div>

      {/* Primary Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="surface-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Time to resolve
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">Resolution duration in minutes</p>
            </div>
          </div>
          {(data.timelineTrend ?? []).length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-[#8293A8] text-center">
              Resolution timing will appear after incidents are resolved.
            </div>
          ) : (
          <div className="h-64 min-h-[256px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
              <AreaChart data={data.timelineTrend ?? []}>
                <defs>
                  <linearGradient id="mttrGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22D3EE" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#22D3EE" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="key" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#101827',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F4F7FB',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="mttrMinutes"
                  name="Recovery (min)"
                  stroke="#22D3EE"
                  strokeWidth={2}
                  fill="url(#mttrGradient)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          )}
        </div>

        <div className="surface-panel rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Incidents by severity
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">Active &amp; resolved incident counts by priority</p>
          </div>
          {(data.severityCounts ?? []).length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-[#8293A8] text-center">
              Severity details will appear when incidents are reported.
            </div>
          ) : (
          <div className="h-64 min-h-[256px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
              <BarChart data={data.severityCounts ?? []}>
                <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="severity"
                  stroke="#64748B"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="#64748B"
                  fontSize={11}
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#101827',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F4F7FB',
                  }}
                />
                <Bar dataKey="count" name="Incidents" radius={[6, 6, 0, 0]}>
                  {(data.severityCounts ?? []).map((entry) => (
                    <Cell
                      key={entry.severity}
                      fill={SEVERITY_COLORS[entry.severity] ?? '#3B82F6'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
        </div>
      </div>

      {/* Outcomes + Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 surface-panel rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Recorded resolution outcomes
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Outcomes recorded by your team
            </p>
          </div>
          {(data.outcomeStats ?? []).length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-[#8293A8] text-center">
              Resolution outcomes will appear after your team records them.
            </div>
          ) : (
          <div className="h-56 min-h-[224px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart data={data.outcomeStats ?? []} layout="vertical">
                <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" stroke="#64748B" fontSize={11} allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="outcome" stroke="#9BAEC5" fontSize={12} width={64} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#101827',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F4F7FB',
                  }}
                />
                <Bar dataKey="count" name="Attempts" radius={[0, 6, 6, 0]} barSize={24}>
                  {(data.outcomeStats ?? []).map((entry) => (
                    <Cell
                      key={entry.outcome}
                      fill={OUTCOME_COLORS[entry.outcome] ?? '#22D3EE'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
        </div>

        <div className="lg:col-span-5 surface-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Incidents by category
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">Share of reported incidents</p>
            </div>
            <Layers className="w-4 h-4 text-[#64748B]" />
          </div>
          {(data.categoryDistribution ?? []).length === 0 ? (
            <p className="text-xs text-[#64748B] py-8 text-center">No categorized incidents yet.</p>
          ) : (
            <div className="space-y-3">
              {data.categoryDistribution.map((cat) => {
                const pct = totalIncidents > 0 ? Math.round((cat.count / totalIncidents) * 100) : 0;
                return (
                  <div key={cat.category} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#F4F7FB] truncate">{cat.category}</span>
                      <span className="font-mono text-[#9BAEC5] tabular-nums">
                        {cat.count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#070B14] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] to-[#3B82F6]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Service Reliability Table */}
      <div className="surface-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Service overview
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-[#9BAEC5] bg-[#0A1020]/60">
                <th className="py-3 px-6 font-medium">Service</th>
                <th className="py-3 px-6 font-medium">Tier</th>
                <th className="py-3 px-6 font-medium">Health</th>
                <th className="py-3 px-6 font-medium">Incident Load</th>
                <th className="py-3 px-6 font-medium text-right">Incidents</th>
                <th className="py-3 px-6 font-medium text-right">Avg. time to resolve</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {(data.serviceReliability ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-sm text-[#8293A8]">
                    Service data will appear when services are added to this workspace.
                  </td>
                </tr>
              ) : (data.serviceReliability ?? []).map((row) => {
                const loadPct = Math.round((row.incidentsCount / maxServiceIncidents) * 100);
                return (
                  <tr key={row.service} className="hover:bg-[#142033]/40 transition-colors">
                    <td className="py-3.5 px-6 font-mono text-xs text-[#F4F7FB]">{row.service}</td>
                    <td className="py-3.5 px-6 font-mono text-xs text-[#9BAEC5]">{row.tier}</td>
                    <td className="py-3.5 px-6">
                      <StatusText status={row.healthStatus} />
                    </td>
                    <td className="py-3.5 px-6 w-40">
                      <div className="h-1.5 rounded-full bg-[#070B14] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#22D3EE]"
                          style={{ width: `${loadPct}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3.5 px-6 font-mono text-xs text-right tabular-nums text-[#F4F7FB]">
                      {row.incidentsCount}
                    </td>
                    <td className="py-3.5 px-6 font-mono text-xs text-right tabular-nums text-[#9BAEC5]">
                      {row.avgMttrMinutes ? `${row.avgMttrMinutes}m` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <section className="surface-panel rounded-xl overflow-hidden" aria-labelledby="investigation-summaries-heading">
        <div className="px-5 py-4 border-b border-slate-800/80">
          <h2 id="investigation-summaries-heading" className="font-display text-base font-semibold text-[#F4F7FB]">
            Recent investigation summaries
          </h2>
          <p className="text-xs text-[#8293A8] mt-1">
            AI hypotheses are possibilities, not confirmed causes. Resolutions below reflect outcomes recorded by your team.
          </p>
        </div>
        {incidentsQuery.isLoading ? (
          <p className="px-5 py-6 text-sm text-[#8293A8]" role="status">Loading recent incidents…</p>
        ) : incidentsQuery.isError ? (
          <p className="px-5 py-6 text-sm text-[#8293A8]">Recent incident summaries are temporarily unavailable.</p>
        ) : recentIncidents.length === 0 ? (
          <p className="px-5 py-6 text-sm text-[#8293A8]">No incidents have been reported yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/60">
            {recentIncidents.map((incident: IncidentRecord, index: number) => {
              const detail = investigationQueries[index]?.data as
                | {
                    hypotheses?: HypothesisRecord[];
                    recommendations?: RecommendationRecord[];
                  }
                | undefined;
              const hypothesis = detail?.hypotheses?.[0];
              const recommendation = detail?.recommendations?.[0];
              return (
                <article key={incident.id} className="px-5 py-4 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <Link to={`/app/incidents/${incident.id}`} className="text-sm font-medium text-[#F4F7FB] hover:text-[#22D3EE]">
                      {incident.title}
                    </Link>
                    <div className="flex items-center gap-3 text-xs">
                      <SeverityIndicator severity={incident.severity} />
                      <StatusText status={incident.status} />
                      <span className="text-[#8293A8]">{formatRelativeTime(incident.createdAt)}</span>
                    </div>
                  </div>
                  {hypothesis ? (
                    <div className="text-sm text-[#C7D2E0]">
                      <span className="text-[#22D3EE]">AI hypothesis · </span>
                      {hypothesis.explanation}
                      {hypothesis.uncertaintyNote && (
                        <p className="text-xs text-amber-200 mt-1">Uncertainty: {hypothesis.uncertaintyNote}</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[#8293A8]">No investigation summary is stored for this incident yet.</p>
                  )}
                  {recommendation && (
                    <p className="text-xs text-[#9BAEC5]">
                      Suggested next step · {recommendation.summary} · {recommendation.approvalStatus.replace(/_/g, ' ')}
                    </p>
                  )}
                  {incident.status === 'resolved' && incident.finalOutcome && (
                    <p className="text-xs text-[#9BAEC5]">
                      Recorded resolution · {incident.finalOutcome}
                      {incident.recoveryMinutes ? ` · ${incident.recoveryMinutes} minutes` : ''}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </PageTransition>
  );
}
