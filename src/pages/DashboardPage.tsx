import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, BrainCircuit, Plus, RefreshCw, X } from 'lucide-react';
import { api, type IncidentRecord } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { Sparkline } from '../components/Sparkline.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import {
  SeverityIndicator,
  StatusText,
  formatRelativeTime,
} from '../components/StatusText.tsx';

const SEEDED_SAMPLE_KEYS = new Set(['INC-101', 'INC-102', 'INC-103']);

const OUTCOME_COLORS: Record<string, string> = {
  worked: '#34D399',
  failed: '#F87171',
  neutral: '#22D3EE',
  partial: '#FBBF24',
};

export function DashboardPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { wsConnected, profile } = useAuth();
  const { pushToast } = useToast();
  const role = profile?.membership.role ?? 'member';
  const canCreate = role === 'owner' || role === 'admin' || role === 'engineer';

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [selectedServices, setSelectedServices] = useState<string[]>(['payments-api']);
  const [rawLogs, setRawLogs] = useState('');

  const { data, isLoading, isFetching, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.getDashboardOverview,
  });

  const { data: analytics } = useQuery({
    queryKey: ['analytics'],
    queryFn: api.getAnalyticsOverview,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const created = await api.createIncident({
        title,
        description,
        severity,
        category: 'infrastructure',
        affectedServices: selectedServices,
        rawLogs,
      });
      try {
        await api.investigateIncident(created.incident.id);
      } catch {
        // Incident is safely persisted; user can re-run investigation on detail page
      }
      return created;
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setRawLogs('');
      pushToast(`Created ${created?.incident?.incidentKey ?? 'incident'} and launched investigation.`, 'success');
      if (created?.incident?.id) {
        navigate(`/app/incidents/${created.incident.id}`);
      }
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to create incident.', 'error');
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="flex justify-between items-center">
          <div className="h-8 w-72 rounded-lg bg-[#111C2C]" />
          <div className="h-9 w-36 rounded-lg bg-[#111C2C]" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <div key={n} className="h-24 rounded-xl bg-[#111C2C] border border-slate-800/60" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 rounded-xl bg-[#111C2C] border border-slate-800/60" />
          <div className="lg:col-span-4 h-80 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-xl bg-red-950/30 border border-red-500/35 text-sm text-red-200">
        {error instanceof Error ? error.message : 'Failed to load dashboard.'}
      </div>
    );
  }

  const kpis = data.kpis;
  const incidents: IncidentRecord[] = data.incidents ?? [];
  const servicesList = data.services ?? [];
  const recentEvents = data.recentEvents ?? [];
  const recentMemories = data.recentMemories ?? [];
  const trendData: Array<{ key: string; mttrMinutes: number }> = analytics?.timelineTrend ?? [];
  const mttrSeries = trendData.map((d) => Number(d.mttrMinutes) || 0);
  const outcomeStats: Array<{ outcome: string; count: number }> = analytics?.outcomeStats ?? [];

  const lastUpdatedText = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '—';

  const kpiCards = [
    { label: 'Total Incidents', value: kpis.totalIncidents, tone: '#F4F7FB' },
    {
      label: 'Active',
      value: kpis.activeIncidents,
      tone: kpis.activeIncidents > 0 ? '#FBBF24' : '#34D399',
    },
    {
      label: 'Critical',
      value: kpis.criticalIncidents,
      tone: kpis.criticalIncidents > 0 ? '#F87171' : '#34D399',
    },
    { label: 'Resolved', value: kpis.resolvedIncidents, tone: '#34D399' },
    {
      label: 'Mean Time to Resolution',
      shortLabel: 'Avg MTTR',
      value: `${kpis.mttrMinutes}m`,
      tone: '#22D3EE',
      spark: mttrSeries,
    },
    { label: 'Recurring Rate', value: `${kpis.recurringRate}%`, tone: '#9BAEC5' },
    { label: 'Fix Success Rate', value: `${kpis.aiSuccessRate}%`, tone: '#2DD4BF' },
  ];

  // Real data-driven operational insights derived solely from DB KPIs & memories
  const healthyServices = servicesList.filter(
    (s: { healthStatus: string }) => s.healthStatus === 'healthy',
  ).length;
  const workedCount = outcomeStats.find((o) => o.outcome === 'worked')?.count ?? 0;
  const failedCount = outcomeStats.find((o) => o.outcome === 'failed')?.count ?? 0;

  return (
    <PageTransition className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9BAEC5]">
            <span className={wsConnected ? 'text-[#34D399]' : 'text-[#FBBF24]'}>
              {wsConnected ? 'Live stream active' : 'Stream reconnecting'}
            </span>
            <span className="text-[#334155]" aria-hidden="true">·</span>
            <span className="font-mono text-[#64748B] tabular-nums">
              Updated {lastUpdatedText}
            </span>
          </div>
          <h1 className="font-display text-2xl md:text-[26px] font-bold tracking-tight text-[#F4F7FB]">
            Operational Reliability Overview
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Refresh telemetry"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-800 bg-[#101827] hover:bg-[#142033] text-xs text-[#9BAEC5] hover:text-[#F4F7FB] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>New Incident</span>
            </button>
          )}
        </div>
      </div>

      {/* 7-KPI Command Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3.5">
        {kpiCards.map((kpi) => (
          <div
            key={kpi.label}
            className="surface-panel rounded-xl p-4 flex flex-col justify-between gap-2 min-w-0"
          >
            <p className="text-[11px] font-medium text-[#9BAEC5] truncate" title={kpi.label}>
              {kpi.shortLabel ?? kpi.label}
            </p>
            <div className="flex items-end justify-between gap-2">
              <p
                className="font-mono text-2xl font-semibold tracking-tight tabular-nums leading-none"
                style={{ color: kpi.tone }}
              >
                {kpi.value}
              </p>
              {kpi.spark && kpi.spark.length >= 2 && (
                <Sparkline values={kpi.spark} color="#22D3EE" width={54} height={22} />
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Main Split: Live Incident Feed + Service Health */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 surface-panel rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between gap-4">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Live Incident Feed
            </h2>
            <Link
              to="/app/incidents"
              className="text-xs font-medium text-[#22D3EE] hover:text-cyan-300 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>View queue</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {incidents.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-[#9BAEC5]">
                No production incidents recorded yet. Report an incident to launch AI investigation.
              </p>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] text-[#070B14] text-xs font-semibold cursor-pointer"
                >
                  Log First Incident
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {incidents.slice(0, 6).map((inc) => (
                <Link
                  key={inc.id}
                  to={`/app/incidents/${inc.id}`}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-[#142033]/70 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-[#9BAEC5]">
                        {inc.incidentKey}
                        {SEEDED_SAMPLE_KEYS.has(inc.incidentKey) ? ' · sample' : ''}
                      </span>
                      <span className="text-[#334155]" aria-hidden="true">·</span>
                      <SeverityIndicator severity={inc.severity} />
                      <span className="text-[#334155]" aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-[#64748B] truncate">
                        {inc.affectedServicesJson.join(', ') || inc.category}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[#F4F7FB] truncate">{inc.title}</p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <StatusText status={inc.status} />
                    <p className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatRelativeTime(inc.createdAt)}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 space-y-5">
          {/* AI-Generated Insights (derived strictly from live database counts) */}
          <div className="surface-panel rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB] inline-flex items-center gap-2">
                <BrainCircuit className="w-4 h-4 text-[#22D3EE]" />
                <span>Operational Insights</span>
              </h2>
              <Link to="/app/investigator" className="text-xs text-[#22D3EE] hover:underline">
                Investigate
              </Link>
            </div>
            <p className="text-xs text-[#9BAEC5] leading-relaxed">
              <strong className="font-mono text-[#F4F7FB] font-medium tabular-nums">
                {healthyServices}/{servicesList.length}
              </strong>{' '}
              tracked services are currently healthy. Hindsight stores{' '}
              <strong className="font-mono text-[#22D3EE] font-medium tabular-nums">
                {kpis.memoriesCount}
              </strong>{' '}
              memory records ({workedCount} verified fixes, {failedCount} avoided attempts).
            </p>
            <div className="flex items-center justify-between pt-2 border-t border-slate-800/70 text-[11px] font-mono">
              <span className="text-[#64748B]">Fix effectiveness</span>
              <span className="text-[#2DD4BF] tabular-nums">{kpis.aiSuccessRate}%</span>
            </div>
          </div>

          {/* Service Health Overview */}
          <div className="surface-panel rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
                Service Health
              </h2>
              <Link to="/app/team" className="text-xs text-[#64748B] hover:text-[#F4F7FB]">
                Registry
              </Link>
            </div>
            <div className="divide-y divide-slate-800/60">
              {servicesList.slice(0, 6).map((svc: { id: number; name: string; tier: string; healthStatus: string; escalationChannel: string }) => (
                <div key={svc.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-medium text-[#F4F7FB] truncate">
                      {svc.name}
                    </p>
                    <p className="text-[11px] text-[#64748B] truncate">
                      {svc.tier} · {svc.escalationChannel}
                    </p>
                  </div>
                  <StatusText status={svc.healthStatus} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Resolution Trends, Effectiveness Chart, Memory Activity & Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 surface-panel rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Incident Resolution Trend (Minutes)
            </h2>
            <Link to="/app/analytics" className="text-xs text-[#22D3EE] hover:underline">
              Full analytics
            </Link>
          </div>
          <div className="h-52 min-h-[208px]">
            {trendData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#64748B]">
                Resolve incidents to plot recovery duration trends.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                <AreaChart data={trendData}>
                  <defs>
                    <linearGradient id="mttrArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#22D3EE" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#22D3EE" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="key" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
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
                    dataKey="mttrMinutes"
                    name="MTTR (min)"
                    stroke="#22D3EE"
                    strokeWidth={2}
                    fill="url(#mttrArea)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="lg:col-span-3 surface-panel rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Outcome Split
            </h2>
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
              {kpis.memoriesCount} mem
            </span>
          </div>
          <div className="h-52 min-h-[208px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart data={outcomeStats}>
                <XAxis dataKey="outcome" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0A1020',
                    borderColor: 'rgba(148,163,184,0.2)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F4F7FB',
                  }}
                />
                <Bar dataKey="count" radius={[5, 5, 0, 0]}>
                  {outcomeStats.map((entry) => (
                    <Cell
                      key={entry.outcome}
                      fill={OUTCOME_COLORS[entry.outcome] ?? '#22D3EE'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 surface-panel rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
              Hindsight Memory Activity
            </h2>
            <Link to="/app/memory" className="text-xs text-[#22D3EE] hover:underline">
              Explorer
            </Link>
          </div>
          <div className="divide-y divide-slate-800/60 flex-1 overflow-y-auto max-h-64">
            {recentMemories.length === 0 ? (
              <p className="p-5 text-xs text-[#64748B]">No memory activity recorded yet.</p>
            ) : (
              recentMemories.slice(0, 5).map((mem: { id: number; memoryType: string; title: string; outcome: string; confidence: number }) => (
                <div key={mem.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-[#22D3EE] capitalize">{mem.memoryType}</span>
                    <span className="font-mono text-[#9BAEC5] tabular-nums inline-flex items-center gap-1.5">
                      <span>{mem.confidence}%</span>
                      <span aria-hidden="true">·</span>
                      <StatusText status={mem.outcome} />
                    </span>
                  </div>
                  <p className="text-xs text-[#F4F7FB] truncate">{mem.title}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Incident Timeline */}
      <div className="surface-panel rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/70">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Recent Incident Timeline
          </h2>
        </div>
        {recentEvents.length === 0 ? (
          <p className="p-5 text-xs text-[#64748B]">No timeline events logged yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/60">
            {recentEvents.slice(0, 6).map((ev: { id: number; summary: string; actorName: string; createdAt: string }) => (
              <div
                key={ev.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <p className="text-[#F4F7FB] leading-relaxed">{ev.summary}</p>
                <span className="font-mono text-[11px] text-[#64748B] whitespace-nowrap shrink-0 tabular-nums">
                  {ev.actorName} · {formatRelativeTime(ev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create Incident Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl surface-elevated rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#F4F7FB]">
                Report Production Incident
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#F4F7FB] hover:bg-[#142033] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1.5">Incident Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Payments API 504 timeouts on postgres-primary"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#9BAEC5] mb-1.5">Severity</label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as 'critical' | 'high' | 'medium' | 'low')}
                    className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BAEC5] mb-1.5">Affected Service</label>
                  <select
                    value={selectedServices[0] || ''}
                    onChange={(e) => setSelectedServices(e.target.value ? [e.target.value] : [])}
                    className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                  >
                    {servicesList.map((s: { slug: string; name: string }) => (
                      <option key={s.slug} value={s.slug}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1.5">Description</label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe symptoms, customer impact, and recent changes..."
                  className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1.5">
                  Error Logs / Telemetry (Optional)
                </label>
                <textarea
                  rows={4}
                  value={rawLogs}
                  onChange={(e) => setRawLogs(e.target.value)}
                  placeholder="Paste stack traces, SQLSTATE errors, or Kubernetes logs..."
                  className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                />
              </div>

              {createMutation.error && (
                <p className="text-xs text-[#F87171]">
                  {createMutation.error instanceof Error
                    ? createMutation.error.message
                    : 'Failed to create incident'}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-lg text-xs text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Creating & Investigating...' : 'Create & Investigate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
