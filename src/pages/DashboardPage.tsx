import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CircleAlert,
  CircleCheck,
  Clock3,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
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
import { api, type IncidentRecord, type MemoryRecord, type RecommendationRecord } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { SeverityIndicator, StatusText, formatRelativeTime } from '../components/StatusText.tsx';

interface DashboardOverview {
  kpis: {
    totalIncidents: number;
    activeIncidents: number;
    criticalIncidents: number;
    investigatingIncidents: number;
    resolvedIncidents: number;
  };
  incidents: IncidentRecord[];
  severityCounts: Array<{ severity: string; count: number }>;
  incidentTrend: Array<{ date: string; label: string; count: number }>;
  services: Array<{ id: number; name: string; healthStatus: string }>;
  recentEvents: Array<{ id: number; summary: string; actorName: string; createdAt: string }>;
  recentMemories: MemoryRecord[];
}

function MetricCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number | string;
  icon: typeof Activity;
  tone: string;
}) {
  return (
    <div
      className="surface-panel rounded-xl p-5 border border-[#DCD7CC] flex items-center justify-between gap-4 min-w-0"
      style={{ borderTopColor: tone }}
    >
      <div className="min-w-0 space-y-2">
        <p className="text-[11px] font-medium text-[#52525B] uppercase tracking-wider">{label}</p>
        <p className="font-display text-2xl font-semibold tracking-tight tabular-nums text-[#18181B]">
          {value}
        </p>
      </div>
      <span className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: `${tone}18` }}>
        <Icon className="w-5 h-5" style={{ color: tone }} aria-hidden="true" />
      </span>
    </div>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { profile, wsConnected } = useAuth();
  const canCreate = ['owner', 'admin', 'engineer'].includes(profile?.membership.role ?? 'member');
  const overviewQuery = useQuery<DashboardOverview>({
    queryKey: ['dashboard'],
    queryFn: api.getDashboardOverview,
  });
  const incidentsQuery = useQuery({
    queryKey: ['incidents'],
    queryFn: api.getIncidents,
    staleTime: 15_000,
  });

  const overview = overviewQuery.data;
  const allIncidents = incidentsQuery.data?.incidents;
  const recentIncidents = overview?.incidents ?? [];
  const services = overview?.services ?? [];
  const recentEvents = overview?.recentEvents ?? [];
  const recentMemories = overview?.recentMemories ?? [];
  const nextIncident = allIncidents?.find((incident) => incident.status !== 'resolved');

  const recommendationQuery = useQuery({
    queryKey: ['incident-detail', nextIncident?.id],
    queryFn: () => api.getIncidentDetail(nextIncident!.id),
    enabled: Boolean(nextIncident?.id),
    staleTime: 15_000,
  });
  const detail = recommendationQuery.data as
    | { recommendations?: RecommendationRecord[] }
    | undefined;
  const recommendation = detail?.recommendations?.find(
    (item) => item.approvalStatus === 'pending_approval',
  );

  const urgentIncidents =
    allIncidents?.filter(
      (incident) =>
        incident.severity === 'critical' &&
        incident.status !== 'resolved',
    ) ?? [];
  const affectedServices = services.filter(
    (service) => service.healthStatus === 'degraded' || service.healthStatus === 'outage',
  );
  const alerts = [
    ...urgentIncidents.map((incident) => ({
      id: `incident-${incident.id}`,
      title: incident.title,
      detail: `${incident.incidentKey} · ${incident.status}`,
      to: `/app/incidents/${incident.id}`,
      tone: 'critical' as const,
    })),
    ...affectedServices.map((service) => ({
      id: `service-${service.id}`,
      title: service.name,
      detail: `Service is ${service.healthStatus}`,
      to: '/app/team',
      tone: service.healthStatus === 'outage' ? ('critical' as const) : ('warning' as const),
    })),
  ].slice(0, 4);

  if (overviewQuery.isLoading) {
    return (
      <div className="space-y-6" aria-label="Loading overview" aria-busy="true">
        <div className="h-10 w-64 rounded-lg bg-[#F4F1EA] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map((item) => (
            <div key={item} className="h-28 rounded-xl bg-[#F4F1EA] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div className="h-80 xl:col-span-2 rounded-xl bg-[#F4F1EA] animate-pulse" />
          <div className="h-80 rounded-xl bg-[#F4F1EA] animate-pulse" />
        </div>
      </div>
    );
  }

  if (overviewQuery.error || !overview) {
    return (
      <div className="p-5 rounded-xl bg-red-950/30 border border-red-500/35 text-sm text-red-200" role="alert">
        {overviewQuery.error instanceof Error
          ? overviewQuery.error.message
          : 'We could not load your overview. Please try again.'}
        <button
          type="button"
          onClick={() => void overviewQuery.refetch()}
          className="ml-3 text-[#22D3EE] underline underline-offset-2"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <PageTransition className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs text-[#9BAEC5]">
            <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} aria-hidden="true" />
            <span>{wsConnected ? 'Live updates on' : 'Reconnecting to live updates'}</span>
          </div>
          <h1 className="font-display text-2xl md:text-3xl font-semibold tracking-tight text-[#F4F7FB]">
            Welcome back{profile?.user.displayName ? `, ${profile.user.displayName.split(' ')[0]}` : ''}
          </h1>
          <p className="text-sm text-[#9BAEC5]">
            A clear view of what needs attention across your team.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void overviewQuery.refetch();
              void incidentsQuery.refetch();
            }}
            disabled={overviewQuery.isFetching || incidentsQuery.isFetching}
            className="inline-flex items-center gap-2 min-h-[42px] px-3 rounded-lg border border-slate-700/80 bg-[#101827] text-sm text-[#C7D2E0] hover:text-white hover:border-slate-600 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${(overviewQuery.isFetching || incidentsQuery.isFetching) ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          {canCreate && (
            <Link
              to="/app/incidents?create=1"
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-sm transition-colors"
            >
              <CircleAlert className="w-4 h-4" aria-hidden="true" />
              Report an Incident
            </Link>
          )}
        </div>
      </header>

      {incidentsQuery.isError && (
        <div className="p-3 rounded-lg border border-amber-400/30 bg-amber-950/20 text-sm text-amber-100" role="status">
          Recent incident details and alerts are temporarily unavailable. Workspace totals remain current.
        </div>
      )}

      <section aria-label="Incident summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <MetricCard label="Total incidents" value={overview.kpis.totalIncidents} icon={Activity} tone="#2563EB" />
        <MetricCard label="Open incidents" value={overview.kpis.activeIncidents} icon={ShieldAlert} tone="#A15C07" />
        <MetricCard label="Critical incidents" value={overview.kpis.criticalIncidents} icon={CircleAlert} tone="#B42318" />
        <MetricCard label="Investigations in progress" value={overview.kpis.investigatingIncidents} icon={BrainCircuit} tone="#0F766E" />
        <MetricCard label="Resolved incidents" value={overview.kpis.resolvedIncidents} icon={CircleCheck} tone="#166534" />
      </section>

      <section aria-label="Incident trends and severity" className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="surface-panel rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Incident trend</h2>
            <p className="text-xs text-[#7F91A9] mt-1">Reported incidents over the last 14 days</p>
          </div>
          {overview.incidentTrend.every((day) => day.count === 0) ? (
            <div className="h-56 flex items-center justify-center text-sm text-[#8293A8] text-center">
              Incident activity will appear here as reports are created.
            </div>
          ) : (
            <div className="h-56 min-h-[224px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                <AreaChart data={overview.incidentTrend}>
                  <CartesianGrid stroke="#E6E1D7" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#DCD7CC',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#18181B',
                    }}
                    labelFormatter={(label, payload) => payload[0]?.payload.date ?? label}
                  />
                  <Area type="monotone" dataKey="count" name="Incidents" stroke="#2563EB" strokeWidth={2} fill="#EEF3FE" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-panel rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Severity distribution</h2>
            <p className="text-xs text-[#7F91A9] mt-1">All active and resolved incidents</p>
          </div>
          {overview.kpis.totalIncidents === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-[#8293A8] text-center">
              Severity details will appear when incidents are reported.
            </div>
          ) : (
            <div className="h-56 min-h-[224px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                <BarChart data={overview.severityCounts}>
                  <CartesianGrid stroke="#E6E1D7" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="severity" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#DCD7CC',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#18181B',
                    }}
                  />
                  <Bar dataKey="count" name="Incidents" radius={[6, 6, 0, 0]}>
                    {overview.severityCounts.map((entry) => (
                      <Cell
                        key={entry.severity}
                        fill={{
                          critical: '#B42318',
                          high: '#A15C07',
                          medium: '#2563EB',
                          low: '#71717A',
                        }[entry.severity] ?? '#2563EB'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      <section className="surface-panel rounded-xl overflow-hidden" aria-labelledby="service-health-heading">
        <div className="px-5 py-4 border-b border-slate-800/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="service-health-heading" className="font-display text-base font-semibold text-[#F4F7FB]">
              Service health
            </h2>
            <p className="text-xs text-[#7F91A9] mt-1">
              Current status from your workspace service registry
            </p>
          </div>
          <Link to="/app/team" className="text-sm text-[#22D3EE] hover:text-cyan-200 inline-flex items-center gap-1">
            Service ownership <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        {services.length === 0 ? (
          <p className="px-5 py-6 text-sm text-[#8293A8]">
            No services have been registered in this workspace yet.
          </p>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-800/60">
            {services.slice(0, 6).map((service) => (
              <li key={service.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      service.healthStatus === 'outage'
                        ? 'bg-red-700'
                        : service.healthStatus === 'degraded'
                          ? 'bg-amber-700'
                          : service.healthStatus === 'healthy'
                            ? 'bg-emerald-700'
                            : 'bg-stone-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium text-[#F4F7FB] truncate">{service.name}</span>
                </span>
                <StatusText status={service.healthStatus} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 surface-panel rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/70 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Recent incidents</h2>
              <p className="text-xs text-[#7F91A9] mt-1">The latest reports from your workspace</p>
            </div>
            <Link to="/app/incidents" className="text-sm text-[#22D3EE] hover:text-cyan-200 inline-flex items-center gap-1">
              All incidents <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
          {recentIncidents.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-[#C7D2E0]">No incidents have been reported yet.</p>
              <p className="text-xs text-[#7F91A9] mt-1">When one is reported, your team will see it here.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {recentIncidents.slice(0, 6).map((incident) => (
                <Link
                  key={incident.id}
                  to={`/app/incidents/${incident.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-4 hover:bg-[#142033]/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-[#F4F7FB] truncate">{incident.title}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[#8293A8]">{incident.incidentKey}</span>
                      <SeverityIndicator severity={incident.severity} />
                      {incident.affectedServicesJson.length > 0 && (
                        <span className="text-[#8293A8] truncate">
                          {incident.affectedServicesJson.join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <StatusText status={incident.status} />
                    <span className="text-xs text-[#8293A8]">{formatRelativeTime(incident.createdAt)}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-5">
          <section className="surface-panel rounded-xl p-5 space-y-4" aria-labelledby="alerts-heading">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="alerts-heading" className="font-display text-base font-semibold text-[#F4F7FB]">Needs attention</h2>
                <p className="text-xs text-[#7F91A9] mt-1">Critical incidents and service alerts</p>
              </div>
              <CircleAlert className="w-4 h-4 text-amber-300 mt-1" aria-hidden="true" />
            </div>
            {incidentsQuery.isError && (
              <p className="text-sm text-amber-100">
                Incident alerts are unavailable. Any service alerts below are based on current service data.
              </p>
            )}
            {alerts.length === 0 && !incidentsQuery.isError ? (
              <p className="text-sm text-[#9BAEC5]">No urgent alerts in the current incident and service data.</p>
            ) : alerts.length > 0 ? (
              <ul className="space-y-3">
                {alerts.map((alert) => (
                  <li key={alert.id}>
                    <Link to={alert.to} className="flex items-start gap-3 rounded-lg p-2 -mx-2 hover:bg-[#142033]/70">
                      <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${alert.tone === 'critical' ? 'bg-red-400' : 'bg-amber-300'}`} aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-sm text-[#E8EEF6] truncate">{alert.title}</span>
                        <span className="block text-xs text-[#8293A8] mt-0.5">{alert.detail}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className="surface-panel rounded-xl p-5 space-y-3" aria-labelledby="recommendation-heading">
            <div className="flex items-center gap-2">
              <BrainCircuit className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
              <h2 id="recommendation-heading" className="font-display text-base font-semibold text-[#F4F7FB]">AI recommendation</h2>
            </div>
            {recommendationQuery.isLoading ? (
              <p className="text-sm text-[#9BAEC5]" role="status">Loading the latest recommendation…</p>
            ) : recommendationQuery.isError ? (
              <p className="text-sm text-[#9BAEC5]">The latest recommendation could not be loaded.</p>
            ) : recommendation ? (
              <>
                <p className="text-sm font-medium text-[#E8EEF6]">{recommendation.title}</p>
                <p className="text-xs text-[#9BAEC5] leading-relaxed">{recommendation.summary}</p>
                <p className="text-xs text-[#8293A8]">AI suggestion · awaiting human review</p>
                <button
                  type="button"
                  onClick={() => nextIncident && navigate(`/app/incidents/${nextIncident.id}`)}
                  className="text-sm text-[#22D3EE] hover:text-cyan-200 inline-flex items-center gap-1"
                >
                  Review recommendation <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </>
            ) : (
              <p className="text-sm text-[#9BAEC5]">
                {nextIncident
                  ? 'No pending recommendation is available for the latest open incident.'
                  : 'Run an investigation on an open incident to see suggested next steps here.'}
              </p>
            )}
          </section>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="surface-panel rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Clock3 className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Recent activity</h2>
          </div>
          {recentEvents.length === 0 ? (
            <p className="text-sm text-[#8293A8]">Activity will appear here as your team reports and resolves incidents.</p>
          ) : (
            <ul className="space-y-3">
              {recentEvents.slice(0, 5).map((event) => (
                <li key={event.id} className="border-l border-slate-700 pl-3">
                  <p className="text-sm text-[#D5DEE9] leading-relaxed">{event.summary}</p>
                  <p className="text-xs text-[#8293A8] mt-1">{event.actorName} · {formatRelativeTime(event.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="surface-panel rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <BookOpen className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Past lessons</h2>
          </div>
          {recentMemories.length === 0 ? (
            <p className="text-sm text-[#8293A8]">Lessons from resolved incidents will appear here.</p>
          ) : (
            <ul className="space-y-3">
              {recentMemories.slice(0, 3).map((memory) => (
                <li key={memory.id} className="space-y-1">
                  <p className="text-sm text-[#E8EEF6] line-clamp-2">{memory.title}</p>
                  <StatusText status={memory.outcome} />
                </li>
              ))}
            </ul>
          )}
          <Link to="/app/lessons" className="mt-4 inline-flex items-center gap-1 text-sm text-[#22D3EE] hover:text-cyan-200">
            View past lessons <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="surface-panel rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Activity className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">Quick actions</h2>
          </div>
          <div className="space-y-2">
            {canCreate && (
              <Link to="/app/incidents?create=1" className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-700/70 hover:border-[#22D3EE]/50 hover:bg-[#142033]/50 text-sm text-[#E8EEF6]">
                Report an incident <ArrowRight className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
              </Link>
            )}
            <Link to="/app/investigation" className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-700/70 hover:border-[#22D3EE]/50 hover:bg-[#142033]/50 text-sm text-[#E8EEF6]">
              Start an investigation <ArrowRight className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
            </Link>
            <Link to="/app/runbooks" className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-700/70 hover:border-[#22D3EE]/50 hover:bg-[#142033]/50 text-sm text-[#E8EEF6]">
              Browse runbooks <ArrowRight className="w-4 h-4 text-[#22D3EE]" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    </PageTransition>
  );
}
