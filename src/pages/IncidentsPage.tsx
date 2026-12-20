import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [showCreate, setShowCreate] = useState(searchParams.get('create') === '1' && canWrite);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [serviceSlug, setServiceSlug] = useState('');
  const [rawLogs, setRawLogs] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [validationErrors, setValidationErrors] = useState<{
    title?: string;
    description?: string;
    service?: string;
  }>({});

  useEffect(() => {
    if (searchParams.get('create') === '1' && canWrite) setShowCreate(true);
  }, [searchParams, canWrite]);

  const closeCreate = () => {
    setShowCreate(false);
    if (searchParams.get('create') === '1') {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('create');
      setSearchParams(nextParams, { replace: true });
    }
  };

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
      const category = 'infrastructure';
      let payload = {
        title: title.trim(),
        description: description.trim(),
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
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim()
              : title.trim(),
          description:
            typeof parsed.description === 'string' && parsed.description.trim()
              ? parsed.description.trim()
              : description.trim(),
          severity:
            parsed.severity === 'critical' ||
            parsed.severity === 'high' ||
            parsed.severity === 'medium' ||
            parsed.severity === 'low'
              ? parsed.severity
              : severity,
          category:
            typeof parsed.category === 'string' && parsed.category ? parsed.category : category,
          affectedServices:
            Array.isArray(parsed.services) && parsed.services.some((service) => typeof service === 'string' && service.trim())
              ? parsed.services.filter((service): service is string => typeof service === 'string' && Boolean(service.trim()))
              : payload.affectedServices,
          rawLogs: typeof parsed.logs === 'string' ? parsed.logs : rawLogs,
        };
      }
      const created = await api.createIncident(payload);
      let investigationError: string | undefined;
      try {
        await api.investigateIncident(created.incident.id);
      } catch (error) {
        investigationError =
          error instanceof Error ? error.message : 'The investigation could not be started.';
      }
      return { created, investigationError };
    },
    onSuccess: ({ created, investigationError }) => {
      queryClient.invalidateQueries({ queryKey: ['incidents'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      closeCreate();
      setTitle('');
      setDescription('');
      setRawLogs('');
      setJsonInput('');
      setServiceSlug('');
      setValidationErrors({});
      pushToast(
        investigationError
          ? 'Incident reported. The investigation did not start; you can retry it from the incident page.'
          : `Incident reported and investigation started for ${created?.incident?.incidentKey ?? 'your incident'}.`,
        investigationError ? 'info' : 'success',
      );
      if (created?.incident?.id) {
        navigate(`/app/incidents/${created.incident.id}`);
      }
    },
    onError: (error) => {
      pushToast(error instanceof Error ? error.message : 'The incident could not be reported.', 'error');
    },
  });

  useEffect(() => {
    if (!showCreate) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !createMutation.isPending) closeCreate();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCreate, createMutation.isPending, searchParams, setSearchParams]);

  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: typeof validationErrors = {};
    if (!title.trim()) errors.title = 'Enter a short title for the incident.';
    if (!description.trim()) errors.description = 'Describe what happened and who is affected.';
    if (!serviceSlug) errors.service = 'Choose the service affected by this incident.';
    setValidationErrors(errors);
    if (Object.keys(errors).length === 0) createMutation.mutate();
  };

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
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F7FB]">
            Incidents
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-0.5">
            {filteredAndSorted.length} incident{filteredAndSorted.length === 1 ? '' : 's'} · Review what happened and track each resolution
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Report an Incident</span>
          </button>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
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

      {/* Incident report form */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="incident-report-title"
            className="w-full max-w-2xl surface-elevated rounded-2xl p-5 sm:p-7 space-y-5 my-8"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 id="incident-report-title" className="font-display text-xl font-semibold text-[#F4F7FB]">
                  Report an incident
                </h2>
                <p className="text-sm text-[#9BAEC5]">
                  Share what happened. Your team can add evidence and review the investigation next.
                </p>
              </div>
              <button
                type="button"
                onClick={closeCreate}
                disabled={createMutation.isPending}
                aria-label="Close modal"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#9BAEC5] hover:text-[#F4F7FB] hover:bg-[#142033] disabled:opacity-50"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={submitCreate} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="incident-title" className="block text-sm font-medium text-[#D5DEE9]">
                  Incident title <span className="text-red-300" aria-hidden="true">*</span>
                </label>
                <input
                  id="incident-title"
                  autoFocus
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    setValidationErrors((current) => ({ ...current, title: undefined }));
                  }}
                  placeholder="For example: Checkout is failing for some customers"
                  aria-invalid={Boolean(validationErrors.title)}
                  aria-describedby={validationErrors.title ? 'incident-title-error' : undefined}
                  className="w-full min-h-[44px] px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                />
                {validationErrors.title && <p id="incident-title-error" className="text-sm text-red-300">{validationErrors.title}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="incident-service" className="block text-sm font-medium text-[#D5DEE9]">
                    Affected service <span className="text-red-300" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="incident-service"
                    value={serviceSlug}
                    onChange={(event) => {
                      setServiceSlug(event.target.value);
                      setValidationErrors((current) => ({ ...current, service: undefined }));
                    }}
                    aria-invalid={Boolean(validationErrors.service)}
                    aria-describedby={validationErrors.service ? 'incident-service-error' : undefined}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                  >
                    <option value="">Choose a service</option>
                    {(servicesData?.services ?? []).map((service: { slug: string; name: string }) => (
                      <option key={service.slug} value={service.slug}>{service.name}</option>
                    ))}
                  </select>
                  {validationErrors.service && <p id="incident-service-error" className="text-sm text-red-300">{validationErrors.service}</p>}
                  {(servicesData?.services ?? []).length === 0 && (
                    <p className="text-xs text-[#8293A8]">Ask a workspace admin to add services before reporting.</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="incident-severity" className="block text-sm font-medium text-[#D5DEE9]">Severity</label>
                  <select
                    id="incident-severity"
                    value={severity}
                    onChange={(event) => setSeverity(event.target.value as 'critical' | 'high' | 'medium' | 'low')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                  >
                    <option value="critical">Critical — major customer impact</option>
                    <option value="high">High — significant impact</option>
                    <option value="medium">Medium — limited impact</option>
                    <option value="low">Low — minor issue</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="incident-description" className="block text-sm font-medium text-[#D5DEE9]">
                  What happened? <span className="text-red-300" aria-hidden="true">*</span>
                </label>
                <textarea
                  id="incident-description"
                  rows={4}
                  value={description}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    setValidationErrors((current) => ({ ...current, description: undefined }));
                  }}
                  placeholder="Describe what people are seeing, when it started, and who or what is affected."
                  aria-invalid={Boolean(validationErrors.description)}
                  aria-describedby={validationErrors.description ? 'incident-description-error' : undefined}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                />
                {validationErrors.description && <p id="incident-description-error" className="text-sm text-red-300">{validationErrors.description}</p>}
              </div>

              <details className="group rounded-lg border border-slate-700/70 bg-[#0A1020]/60">
                <summary className="cursor-pointer px-4 py-3 text-sm text-[#C7D2E0] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#22D3EE]">
                  Add logs or technical details <span className="text-xs text-[#8293A8]">(optional)</span>
                </summary>
                <div className="px-4 pb-4 space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="incident-logs" className="block text-sm font-medium text-[#D5DEE9]">
                      Error logs or stack traces
                    </label>
                    <textarea
                      id="incident-logs"
                      rows={4}
                      value={rawLogs}
                      onChange={(event) => setRawLogs(event.target.value)}
                      placeholder="Paste only relevant lines. Secrets are redacted before storage."
                      className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#F4F7FB] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="incident-json" className="block text-sm font-medium text-[#D5DEE9]">
                      Structured details (JSON)
                    </label>
                    <textarea
                      id="incident-json"
                      rows={3}
                      value={jsonInput}
                      onChange={(event) => setJsonInput(event.target.value)}
                      placeholder='{"title":"...", "severity":"high", "services":["..."], "logs":"..."}'
                      className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#C7D2E0] focus-visible:ring-2 focus-visible:ring-[#22D3EE]/60"
                    />
                  </div>
                </div>
              </details>

              {createMutation.error && (
                <p role="alert" className="text-sm text-[#F87171]">
                  {createMutation.error instanceof Error
                    ? createMutation.error.message
                    : 'The incident could not be reported. Please try again.'}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeCreate}
                  disabled={createMutation.isPending}
                  className="min-h-[44px] px-4 py-2 text-sm text-[#9BAEC5] hover:text-[#F4F7FB] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] text-sm font-semibold disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Reporting incident…' : 'Report incident'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </PageTransition>
  );
}
