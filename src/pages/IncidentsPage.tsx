import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpDown, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react';
import { api, type IncidentRecord } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import {
  SeverityIndicator,
  StatusText,
  formatRelativeTime,
} from '../components/StatusText.tsx';

const SEEDED_SAMPLE_KEYS = new Set(['INC-101', 'INC-102', 'INC-103']);
const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const PAGE_SIZE = 10;

type SortField = 'createdAt' | 'severity' | 'recoveryMinutes';

export function IncidentsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const role = profile?.membership.role ?? 'member';
  const canWrite = role === 'owner' || role === 'admin' || role === 'engineer';

  const initialStatus = searchParams.get('status') || 'all';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [severityFilter, setSeverityFilter] = useState('all');
  const [sortField, setSortField] = useState<SortField>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [category, setCategory] = useState('database-connectivity');
  const [serviceSlug, setServiceSlug] = useState('payments-api');
  const [rawLogs, setRawLogs] = useState('');
  const [jsonInput, setJsonInput] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['incidents'],
    queryFn: api.getIncidents,
  });

  const { data: servicesData } = useQuery({
    queryKey: ['services'],
    queryFn: api.getServices,
  });

  const { data: teamData } = useQuery({
    queryKey: ['team'],
    queryFn: api.getTeam,
  });

  const memberMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of teamData?.members ?? []) {
      map.set(m.userId, m.displayName);
    }
    return map;
  }, [teamData]);

  const quickStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      api.updateIncident(id, { status }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast(`Incident status updated to ${vars.status}.`, 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      let payload = {
        title,
        description,
        severity,
        category,
        affectedServices: serviceSlug ? [serviceSlug] : [],
        rawLogs,
      };
      if (jsonInput.trim()) {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(jsonInput) as Record<string, unknown>;
        } catch {
          throw new Error('Structured JSON payload is invalid. Please fix syntax before submitting.');
        }
        payload = {
          title:
            typeof parsed.title === 'string' && parsed.title
              ? parsed.title
              : title || 'Imported JSON Incident',
          description:
            typeof parsed.description === 'string' && parsed.description
              ? parsed.description
              : description || JSON.stringify(parsed),
          severity:
            parsed.severity === 'critical' ||
            parsed.severity === 'high' ||
            parsed.severity === 'medium' ||
            parsed.severity === 'low'
              ? parsed.severity
              : severity,
          category:
            typeof parsed.category === 'string' && parsed.category ? parsed.category : category,
          affectedServices: Array.isArray(parsed.services)
            ? parsed.services.filter((s): s is string => typeof s === 'string')
            : payload.affectedServices,
          rawLogs: typeof parsed.logs === 'string' ? parsed.logs : rawLogs,
        };
      }
      const created = await api.createIncident(payload);
      try {
        await api.investigateIncident(created.incident.id);
      } catch {
        // Incident is safely persisted; user can re-run investigation on detail page
      }
      return created;
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setRawLogs('');
      setJsonInput('');
      pushToast(`Created ${created?.incident?.incidentKey ?? 'incident'}.`, 'success');
      if (created?.incident?.id) {
        navigate(`/app/incidents/${created.incident.id}`);
      }
    },
  });

  const incidents: IncidentRecord[] = data?.incidents ?? [];

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = incidents.filter((inc) => {
      const matchesStatus = statusFilter === 'all' || inc.status === statusFilter;
      const matchesSeverity = severityFilter === 'all' || inc.severity === severityFilter;
      const matchesSearch =
        !q ||
        inc.title.toLowerCase().includes(q) ||
        inc.incidentKey.toLowerCase().includes(q) ||
        inc.errorSignature.toLowerCase().includes(q) ||
        inc.affectedServicesJson.some((s) => s.toLowerCase().includes(q));
      return matchesStatus && matchesSeverity && matchesSearch;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'severity') {
        cmp = (SEVERITY_RANK[a.severity] ?? 0) - (SEVERITY_RANK[b.severity] ?? 0);
      } else if (sortField === 'recoveryMinutes') {
        cmp = (a.recoveryMinutes ?? 0) - (b.recoveryMinutes ?? 0);
      } else {
        cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [incidents, search, statusFilter, severityFilter, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredAndSorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
    setPage(1);
  };

  return (
    <PageTransition className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F7FB]">
            Incident Queue
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-0.5">
            {filteredAndSorted.length} incident{filteredAndSorted.length === 1 ? '' : 's'} · Search,
            sort, update statuses, or launch Hindsight investigations
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create Incident</span>
          </button>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#101827] border border-slate-800/80 rounded-lg overflow-x-auto max-w-full">
            {['all', 'open', 'investigating', 'mitigated', 'resolved'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#142033] text-[#22D3EE]'
                    : 'text-[#9BAEC5] hover:text-[#F4F7FB]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => {
              setSeverityFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-lg bg-[#101827] border border-slate-800/80 text-xs text-[#F4F7FB]"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search ID, title, service, signature..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#101827] border border-slate-800/80 text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
          />
        </div>
      </div>

      {/* Responsive Table / Cards */}
      <div className="surface-panel rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 rounded-lg bg-[#0A1020]" />
            ))}
          </div>
        ) : pageItems.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-[#9BAEC5]">No incidents match your current filter.</p>
            {(statusFilter !== 'all' || severityFilter !== 'all' || search) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setSeverityFilter('all');
                  setSearch('');
                  setPage(1);
                }}
                className="text-xs text-[#22D3EE] hover:underline cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 bg-[#0A1020]/60 text-[11px] font-medium text-[#9BAEC5]">
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Incident</th>
                    <th className="py-3 px-4">Service</th>
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSort('severity')}
                        className="inline-flex items-center gap-1 hover:text-[#F4F7FB] cursor-pointer"
                      >
                        <span>Severity</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Engineer</th>
                    <th className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('createdAt')}
                        className="inline-flex items-center gap-1 hover:text-[#F4F7FB] cursor-pointer"
                      >
                        <span>Created</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-sm">
                  {pageItems.map((inc) => (
                    <tr key={inc.id} className="hover:bg-[#142033]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#9BAEC5] whitespace-nowrap">
                        {inc.incidentKey}
                        {SEEDED_SAMPLE_KEYS.has(inc.incidentKey) ? ' · sample' : ''}
                      </td>
                      <td className="py-3 px-4 max-w-sm">
                        <Link
                          to={`/app/incidents/${inc.id}`}
                          className="font-medium text-[#F4F7FB] hover:text-[#22D3EE] transition-colors block truncate"
                        >
                          {inc.title}
                        </Link>
                        {inc.errorSignature && (
                          <span className="font-mono text-[11px] text-[#64748B] block truncate">
                            {inc.errorSignature}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#9BAEC5] whitespace-nowrap">
                        {inc.affectedServicesJson.join(', ') || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <SeverityIndicator severity={inc.severity} />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {canWrite ? (
                          <select
                            aria-label={`Status for ${inc.incidentKey}`}
                            value={inc.status}
                            onChange={(e) =>
                              quickStatusMutation.mutate({ id: inc.id, status: e.target.value })
                            }
                            className="px-2 py-1 rounded-md bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] focus:border-[#22D3EE]"
                          >
                            <option value="open">Open</option>
                            <option value="investigating">Investigating</option>
                            <option value="mitigated">Mitigated</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        ) : (
                          <StatusText status={inc.status} />
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#9BAEC5] whitespace-nowrap">
                        {inc.assigneeUserId ? memberMap.get(inc.assigneeUserId) ?? `User #${inc.assigneeUserId}` : 'Unassigned'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#64748B] text-right tabular-nums whitespace-nowrap">
                        {formatRelativeTime(inc.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <Link
                          to={`/app/investigator?incidentId=${inc.id}`}
                          className="text-xs font-medium text-[#22D3EE] hover:text-cyan-300"
                        >
                          Investigate
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Stack (zero horizontal overflow) */}
            <div className="md:hidden divide-y divide-slate-800/70">
              {pageItems.map((inc) => (
                <div key={inc.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[#9BAEC5]">{inc.incidentKey}</span>
                    <SeverityIndicator severity={inc.severity} />
                  </div>
                  <Link
                    to={`/app/incidents/${inc.id}`}
                    className="block text-sm font-semibold text-[#F4F7FB] hover:text-[#22D3EE]"
                  >
                    {inc.title}
                  </Link>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
                    <span className="font-mono truncate">
                      {inc.affectedServicesJson.join(', ') || inc.category}
                    </span>
                    <StatusText status={inc.status} />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatRelativeTime(inc.createdAt)}
                    </span>
                    <Link
                      to={`/app/investigator?incidentId=${inc.id}`}
                      className="text-xs font-medium text-[#22D3EE]"
                    >
                      Open Investigator
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-800/70 flex items-center justify-between text-xs text-[#9BAEC5]">
                <span className="font-mono tabular-nums">
                  Page {safePage} of {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-800 hover:bg-[#142033] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-800 hover:bg-[#142033] disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create Incident Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xl surface-elevated rounded-2xl p-6 space-y-4 my-8">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#F4F7FB]">
                Ingest New Incident
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#F4F7FB] cursor-pointer"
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
                <label className="block text-xs text-[#9BAEC5] mb-1">Title</label>
                <input
                  required={!jsonInput.trim()}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="PostgreSQL connection pool timeout on payments-api"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[#9BAEC5] mb-1">Severity</label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as 'critical' | 'high' | 'medium' | 'low')}
                    className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BAEC5] mb-1">Category</label>
                  <input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BAEC5] mb-1">Service</label>
                  <select
                    value={serviceSlug}
                    onChange={(e) => setServiceSlug(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                  >
                    {(servicesData?.services ?? []).map((s: { slug: string; name: string }) => (
                      <option key={s.slug} value={s.slug}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1">Description</label>
                <textarea
                  required={!jsonInput.trim()}
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1">Raw Error Logs</label>
                <textarea
                  rows={3}
                  value={rawLogs}
                  onChange={(e) => setRawLogs(e.target.value)}
                  placeholder="Paste error logs or stack traces (secrets are redacted automatically)..."
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#F4F7FB]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9BAEC5] mb-1">
                  Or Structured JSON Payload (Optional)
                </label>
                <textarea
                  rows={2}
                  value={jsonInput}
                  onChange={(e) => setJsonInput(e.target.value)}
                  placeholder='{"title":"...", "severity":"critical", "services":["payments-api"], "logs":"..."}'
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#9BAEC5]"
                />
              </div>

              {createMutation.error && (
                <p className="text-xs text-[#F87171]">
                  {createMutation.error instanceof Error
                    ? createMutation.error.message
                    : 'Creation failed'}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-xs text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Ingesting & Investigating...' : 'Submit Incident'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
