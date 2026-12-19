import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Edit3, History, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { formatRelativeTime } from '../components/StatusText.tsx';

interface RunbookRow {
  id: number;
  title: string;
  category: string;
  summary: string;
  contentMarkdown: string;
  effectivenessScore: number;
  usageCount: number;
  tagsJson?: string[];
  updatedAt?: string;
}

function RunbookInstructions({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: Array<
    | { type: 'heading'; text: string }
    | { type: 'paragraph'; text: string }
    | { type: 'ordered' | 'unordered'; items: string[] }
  > = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const listItem = line.match(/^(?:[-*]\s+|\d+[.)]\s+)(.+)$/);
    if (heading) {
      blocks.push({ type: 'heading', text: heading[1] });
    } else if (listItem) {
      const type = /^\d+[.)]\s+/.test(line) ? 'ordered' : 'unordered';
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock?.type === type) lastBlock.items.push(listItem[1]);
      else blocks.push({ type, items: [listItem[1]] });
    } else {
      blocks.push({ type: 'paragraph', text: line });
    }
  }

  return (
    <div className="space-y-3 text-sm text-[#D5DEE9] leading-relaxed">
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          return <h3 key={index} className="font-display font-semibold text-[#F4F7FB]">{block.text}</h3>;
        }
        if (block.type === 'paragraph') {
          return <p key={index} className="whitespace-pre-wrap">{block.text}</p>;
        }
        const List = block.type === 'ordered' ? 'ol' : 'ul';
        return (
          <List key={index} className={`${block.type === 'ordered' ? 'list-decimal' : 'list-disc'} pl-5 space-y-2`}>
            {block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
          </List>
        );
      })}
    </div>
  );
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function RunbooksPage() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const role = profile?.membership.role ?? 'member';
  const canEdit = role === 'owner' || role === 'admin' || role === 'engineer';
  const canDelete = role === 'owner' || role === 'admin';

  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Database');
  const [summary, setSummary] = useState('');
  const [contentMarkdown, setContentMarkdown] = useState('');
  const [changeSummary, setChangeSummary] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['runbooks'],
    queryFn: api.getRunbooks,
  });
  const incidentsQuery = useQuery({
    queryKey: ['incidents'],
    queryFn: api.getIncidents,
    staleTime: 15_000,
  });

  const runbooks: RunbookRow[] = data?.runbooks ?? [];

  const filtered = runbooks.filter((r) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      r.title.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q) ||
      r.summary.toLowerCase().includes(q)
    );
  });

  const activeRunbook =
    filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;
  const relatedIncidents = activeRunbook
    ? (incidentsQuery.data?.incidents ?? []).filter((incident) => {
        const runbookTerms = [
          activeRunbook.category,
          ...(activeRunbook.tagsJson ?? []),
        ].map((term) => term.trim().toLowerCase()).filter(Boolean);
        const incidentTerms = [
          incident.category,
          ...incident.affectedServicesJson,
        ].map((term) => term.trim().toLowerCase()).filter(Boolean);
        return runbookTerms.some((term) => incidentTerms.includes(term));
      })
    : [];

  const { data: versionsData } = useQuery({
    queryKey: ['runbook-versions', activeRunbook?.id],
    queryFn: () => api.getRunbookVersions(activeRunbook!.id),
    enabled: Boolean(showVersions && activeRunbook?.id),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createRunbook({
        title,
        category,
        summary,
        contentMarkdown,
        tags: [category.toLowerCase()],
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['runbooks'] });
      queryClient.invalidateQueries({ queryKey: ['memory'] });
      setShowCreate(false);
      setTitle('');
      setSummary('');
      setContentMarkdown('');
      pushToast('Runbook saved.', 'success');
      if (res?.runbook?.id) setSelectedId(res.runbook.id);
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Create failed.', 'error'),
  });

  const updateMutation = useMutation({
    mutationFn: () =>
      api.updateRunbook(activeRunbook!.id, {
        title,
        category,
        summary,
        contentMarkdown,
        changeSummary: changeSummary.trim() || 'Updated runbook procedure',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['runbooks'] });
      queryClient.invalidateQueries({ queryKey: ['runbook-versions', activeRunbook?.id] });
      setShowEdit(false);
      setChangeSummary('');
      pushToast('Runbook updated with a new version snapshot.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Update failed.', 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteRunbook(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['runbooks'] });
      setConfirmDelete(false);
      setSelectedId(null);
      pushToast('Runbook archived.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Delete failed.', 'error'),
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const contentBase64 = await fileToBase64(file);
      return api.uploadRunbook({
        filename: file.name,
        mimeType: file.type || 'text/plain',
        contentBase64,
        category: 'Uploaded Runbook',
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['runbooks'] });
      if (res?.runbook?.id) setSelectedId(res.runbook.id);
      pushToast(`Uploaded validated runbook: ${res?.file?.safeFilename ?? 'file'}.`, 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Upload rejected.', 'error'),
  });

  const openEditModal = () => {
    if (!activeRunbook) return;
    setTitle(activeRunbook.title);
    setCategory(activeRunbook.category);
    setSummary(activeRunbook.summary);
    setContentMarkdown(activeRunbook.contentMarkdown);
    setChangeSummary('');
    setShowEdit(true);
  };

  return (
    <PageTransition className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F7FB]">
            Runbooks
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-1">
            Practical instructions your team can use during an incident.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.txt,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  uploadMutation.mutate(file);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              disabled={uploadMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/50 text-[#F4F7FB] text-xs font-medium cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>{uploadMutation.isPending ? 'Checking file…' : 'Upload instructions'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTitle('');
                setCategory('Database');
                setSummary('');
                setContentMarkdown('');
                setShowCreate(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-[#2DD4BF] text-[#070B14] text-xs font-semibold cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>New runbook</span>
            </button>
          </div>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search runbooks"
          placeholder="Search by title, service, or purpose…"
          className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0A1020] border border-slate-800 text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
        />
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
          <div className="lg:col-span-5 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-28 rounded-xl bg-[#111C2C] border border-slate-800/60" />
            ))}
          </div>
          <div className="lg:col-span-7 h-96 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-3">
            {filtered.length === 0 ? (
              <div className="surface-panel rounded-xl p-8 text-center text-xs text-[#64748B]">
                No runbooks match your search.
              </div>
            ) : (
              filtered.map((rb) => {
                const isSelected = activeRunbook?.id === rb.id;
                const score = Math.max(0, Math.min(100, rb.effectivenessScore));
                return (
                  <button
                    key={rb.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(rb.id);
                      setConfirmDelete(false);
                    }}
                    className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#142033] border-[#22D3EE]/50 shadow-lg shadow-black/25'
                        : 'surface-panel hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-[#22D3EE]">{rb.category}</span>
                      <span className="font-mono text-[11px] text-[#9BAEC5] tabular-nums">
                        {score}% · {rb.usageCount} uses
                      </span>
                    </div>
                    <h2 className="font-display text-sm font-semibold text-[#F4F7FB] mt-1.5">
                      {rb.title}
                    </h2>
                    <p className="text-xs text-[#9BAEC5] mt-1 line-clamp-2">{rb.summary}</p>
                    <div className="h-1 rounded-full bg-[#070B14] overflow-hidden mt-3" aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] to-[#34D399]"
                        style={{ width: `${score}%` }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="lg:col-span-7 surface-panel rounded-xl p-6">
            {activeRunbook ? (
              <div className="space-y-5">
                <div className="border-b border-slate-800/80 pb-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-mono text-[#22D3EE]">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{activeRunbook.category}</span>
                      <span className="text-[#64748B]">·</span>
                      <span className="text-[#34D399] tabular-nums">
                        {activeRunbook.effectivenessScore}% reported effectiveness
                      </span>
                    </div>
                    <h2 className="font-display text-xl font-bold text-[#F4F7FB]">
                      {activeRunbook.title}
                    </h2>
                    <div>
                      <p className="text-xs font-medium text-[#8293A8] mb-1">Purpose</p>
                      <p className="text-sm text-[#C7D2E0] leading-relaxed">{activeRunbook.summary}</p>
                    </div>
                    <div className="pt-1.5 flex items-center gap-3">
                      <div className="h-1.5 flex-1 max-w-xs rounded-full bg-[#070B14] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] to-[#34D399]"
                          style={{
                            width: `${Math.max(0, Math.min(100, activeRunbook.effectivenessScore))}%`,
                          }}
                        />
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {activeRunbook.usageCount} recorded uses
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowVersions((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 text-xs text-[#F4F7FB] hover:border-slate-500 cursor-pointer transition-colors"
                    >
                      <History className="w-3.5 h-3.5 text-[#9BAEC5]" />
                      <span>Versions</span>
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={openEditModal}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 text-xs text-[#F4F7FB] hover:border-[#22D3EE]/50 cursor-pointer transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#22D3EE]" />
                        <span>Edit</span>
                      </button>
                    )}
                    {canDelete && (
                      confirmDelete ? (
                        <button
                          type="button"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(activeRunbook.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#F87171]/20 border border-[#F87171]/50 text-[#F87171] text-xs font-medium cursor-pointer"
                        >
                          Confirm Archive
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          aria-label="Archive runbook"
                          className="p-1.5 rounded-lg border border-slate-800 text-[#9BAEC5] hover:text-[#F87171] hover:border-[#F87171]/40 cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                <section aria-labelledby="runbook-instructions-heading" className="space-y-3">
                  <h3 id="runbook-instructions-heading" className="text-sm font-semibold text-[#F4F7FB]">
                    Step-by-step instructions
                  </h3>
                  <div className="surface-recessed rounded-lg p-5">
                    <RunbookInstructions content={activeRunbook.contentMarkdown} />
                  </div>
                </section>

                <div className="surface-recessed rounded-lg p-4 space-y-1">
                  <h3 className="text-sm font-semibold text-[#F4F7FB]">Approval requirements</h3>
                  <p className="text-sm text-[#9BAEC5]">
                    No runbook-specific approval setting is stored. Follow your team’s approval process before making production changes.
                  </p>
                </div>

                <section aria-labelledby="related-incidents-heading" className="surface-recessed rounded-lg p-4 space-y-3">
                  <div>
                    <h3 id="related-incidents-heading" className="text-sm font-semibold text-[#F4F7FB]">
                      Related incidents
                    </h3>
                    <p className="text-xs text-[#8293A8] mt-1">
                      Matched by this runbook’s category or service tags.
                    </p>
                  </div>
                  {incidentsQuery.isLoading ? (
                    <p className="text-sm text-[#8293A8]" role="status">Loading incident matches…</p>
                  ) : incidentsQuery.isError ? (
                    <p className="text-sm text-[#8293A8]">Incident matches are temporarily unavailable.</p>
                  ) : relatedIncidents.length === 0 ? (
                    <p className="text-sm text-[#8293A8]">No incidents match this runbook’s category or service tags.</p>
                  ) : (
                    <ul className="space-y-2">
                      {relatedIncidents.slice(0, 5).map((incident) => (
                        <li key={incident.id}>
                          <Link
                            to={`/app/incidents/${incident.id}`}
                            className="flex items-center justify-between gap-3 text-sm text-[#D5DEE9] hover:text-[#22D3EE]"
                          >
                            <span className="truncate">{incident.title}</span>
                            <span className="shrink-0 text-xs text-[#8293A8]">{incident.incidentKey} · {incident.status}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {showVersions && (
                  <div className="surface-recessed rounded-lg p-4 space-y-2.5">
                    <p className="font-display text-xs font-semibold text-[#F4F7FB]">
                      Revision History
                    </p>
                    {(versionsData?.versions ?? []).length === 0 ? (
                      <p className="text-xs text-[#64748B]">No revision records found.</p>
                    ) : (
                      (versionsData?.versions ?? []).map((v: {
                        id: number;
                        versionNumber: number;
                        changeSummary: string;
                        createdAt: string;
                      }) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between text-xs border-b border-slate-800/60 pb-2 last:border-0"
                        >
                          <span className="text-[#F4F7FB]">
                            <span className="font-mono text-[#22D3EE] mr-2">v{v.versionNumber}</span>
                            {v.changeSummary}
                          </span>
                          <span className="font-mono text-[11px] text-[#64748B]">
                            {formatRelativeTime(v.createdAt)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-[#9BAEC5]">Select a runbook to inspect procedures.</p>
            )}
          </div>
        </div>
      )}

      {(showCreate || showEdit) && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl surface-elevated rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#F4F7FB]">
                {showEdit ? 'Edit Runbook' : 'Create Runbook'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  setShowEdit(false);
                }}
                aria-label="Close dialog"
                className="p-1.5 text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (showEdit) {
                  updateMutation.mutate();
                } else {
                  createMutation.mutate();
                }
              }}
              className="space-y-3"
            >
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Runbook Title"
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
              />
              <input
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category (Database, Network, Auth...)"
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
              />
              <input
                required
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Short summary..."
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
              />
              <textarea
                required
                rows={7}
                value={contentMarkdown}
                onChange={(e) => setContentMarkdown(e.target.value)}
                placeholder="Markdown steps, safe diagnostics, and rollback instructions..."
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
              />
              {showEdit && (
                <input
                  value={changeSummary}
                  onChange={(e) => setChangeSummary(e.target.value)}
                  placeholder="Change note for version history (e.g., Added PgBouncer rollback step)"
                  className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
                />
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    setShowEdit(false);
                  }}
                  className="px-4 py-2 text-xs text-[#9BAEC5] hover:text-[#F4F7FB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-[#2DD4BF] text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {showEdit
                    ? updateMutation.isPending
                      ? 'Saving Revision...'
                      : 'Save New Version'
                    : createMutation.isPending
                      ? 'Saving...'
                      : 'Save runbook'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
