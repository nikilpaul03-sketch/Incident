import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, LogOut, Search, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { RoleText, StatusText, formatRelativeTime } from '../components/StatusText.tsx';

export function SettingsPage() {
  const { profile, refreshProfile, signOutUser, wsConnected } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const role = profile?.membership.role ?? 'member';
  const isAdmin = role === 'owner' || role === 'admin';

  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const { data: memoryStatus } = useQuery({
    queryKey: ['memory-status'],
    queryFn: api.getMemoryStatus,
  });

  const [displayName, setDisplayName] = useState(profile?.user.displayName ?? '');
  const [title, setTitle] = useState(profile?.user.title ?? '');
  const [orgName, setOrgName] = useState('');
  const [retentionDays, setRetentionDays] = useState(365);
  const [requireApproval, setRequireApproval] = useState(true);
  const [auditSearch, setAuditSearch] = useState('');

  useEffect(() => {
    if (data?.organization) {
      setOrgName(data.organization.name);
      setRetentionDays(data.organization.memoryRetentionDays);
      setRequireApproval(data.organization.requireHumanApproval);
    }
  }, [data]);

  const profileMutation = useMutation({
    mutationFn: () => api.updateProfile({ displayName, title }),
    onSuccess: async () => {
      await refreshProfile();
      pushToast('Profile saved.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Profile update failed.', 'error'),
  });

  const orgMutation = useMutation({
    mutationFn: () =>
      api.updateSettings({
        name: orgName,
        memoryRetentionDays: retentionDays,
        requireHumanApproval: requireApproval,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      pushToast('Organization policy updated.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Settings update failed.', 'error'),
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-9 w-72 rounded-lg bg-[#111C2C]" />
        <div className="h-24 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-64 rounded-xl bg-[#111C2C] border border-slate-800/60" />
          <div className="h-64 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        </div>
      </div>
    );
  }

  const filteredAudits = (data.auditLogs ?? []).filter((log: {
    action: string;
    actorEmail: string;
    resourceType: string;
  }) => {
    const q = auditSearch.trim().toLowerCase();
    return (
      !q ||
      log.action.toLowerCase().includes(q) ||
      log.actorEmail.toLowerCase().includes(q) ||
      log.resourceType.toLowerCase().includes(q)
    );
  });

  return (
    <PageTransition className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F7FB]">
            Workspace settings
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-1">
            Update your profile and workspace preferences, and review important account activity.
          </p>
        </div>
        <Link
          to="/app/security"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/50 text-xs font-medium text-[#F4F7FB] transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#22D3EE]" />
          <span>Security &amp; activity</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-[#64748B]" />
        </Link>
      </div>

      {/* Session Card */}
      <div className="surface-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 text-xs">
          <p className="font-display text-sm font-semibold text-[#F4F7FB]">
            Active Authenticated Session
          </p>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[#9BAEC5]">
            <span>
              Account: <span className="text-[#F4F7FB] font-mono">{profile?.user.email}</span>
            </span>
            <span className="text-[#64748B]">·</span>
            <span className="inline-flex items-center gap-1">
              Role: <RoleText role={role} />
            </span>
            <span className="text-[#64748B]">·</span>
            <span className="inline-flex items-center gap-1">
              Stream:{' '}
              <span className={wsConnected ? 'text-[#34D399] font-mono' : 'text-[#FBBF24] font-mono'}>
                {wsConnected ? 'Connected' : 'Reconnecting'}
              </span>
            </span>
          </div>
          <p className="font-mono text-[11px] text-[#64748B]">
            Organization: {profile?.organization.name} · Hindsight Bank: {profile?.organization.hindsightBankId}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 hover:border-[#F87171]/50 text-[#F4F7FB] hover:text-[#F87171] text-xs font-medium cursor-pointer transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 surface-panel rounded-xl p-6 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">Engineer Profile</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              profileMutation.mutate();
            }}
            className="space-y-3.5"
          >
            <div>
              <label htmlFor="profile-display-name" className="block text-xs text-[#9BAEC5] mb-1.5">Display Name</label>
              <input
                id="profile-display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
            <div>
              <label htmlFor="profile-operational-title" className="block text-xs text-[#9BAEC5] mb-1.5">Operational Title</label>
              <input
                id="profile-operational-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
            <button
              type="submit"
              disabled={profileMutation.isPending}
              className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-[#2DD4BF] text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
            >
              {profileMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-6 surface-panel rounded-xl p-6 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Hindsight &amp; Governance Policy
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              orgMutation.mutate();
            }}
            className="space-y-3.5"
          >
            <div>
              <label htmlFor="workspace-name" className="block text-xs text-[#9BAEC5] mb-1.5">Organization Name</label>
              <input
                id="workspace-name"
                disabled={!isAdmin}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-sm text-[#F4F7FB] disabled:opacity-60 focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
            <div>
              <label htmlFor="memory-retention-days" className="block text-xs text-[#9BAEC5] mb-1.5">
                Hindsight Memory Retention (Days)
              </label>
              <input
                id="memory-retention-days"
                type="number"
                min={30}
                max={3650}
                disabled={!isAdmin}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-lg bg-[#070B14] border border-slate-700/80 font-mono text-sm text-[#F4F7FB] disabled:opacity-60 focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
            <label className="flex items-center gap-2.5 text-xs text-[#F4F7FB] cursor-pointer pt-1">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={requireApproval}
                onChange={(e) => setRequireApproval(e.target.checked)}
                className="accent-[#22D3EE]"
              />
              <span>Require human approval for all remediation recommendations</span>
            </label>
            {isAdmin && (
              <button
                type="submit"
                disabled={orgMutation.isPending}
                className="px-4 py-2 rounded-lg bg-[#142033] hover:bg-slate-700/80 border border-slate-700 text-[#F4F7FB] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
              >
                {orgMutation.isPending ? 'Updating...' : 'Update Policy'}
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Live Infrastructure Provider Health */}
      <div className="surface-panel rounded-xl p-6 space-y-4">
        <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
          Connected Infrastructure Providers
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="surface-recessed rounded-lg p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F4F7FB]">Hindsight Cloud Memory</p>
              <p className="font-mono text-[11px] text-[#64748B] truncate mt-0.5">
                {memoryStatus?.connectivity?.externalReachable
                  ? `External bank ${memoryStatus.bankId} · ${memoryStatus.connectivity.externalMemoryCount ?? 'n/a'} nodes`
                  : 'External unavailable / PostgreSQL vector mirror active'}
              </p>
            </div>
            <StatusText
              status={
                memoryStatus?.connectivity?.externalReachable
                  ? 'connected'
                  : 'degraded'
              }
            />
          </div>
          <div className="surface-recessed rounded-lg p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F4F7FB]">Gemini Reasoning Engine</p>
              <p className="font-mono text-[11px] text-[#64748B] truncate mt-0.5">
                Server-side proxy ({data.organization?.aiModel || data.runtimeFlags?.defaultAiModel || 'gemini-3.5-flash-lite'})
              </p>
            </div>
            <StatusText
              status={data.runtimeFlags?.geminiConfigured ? 'connected' : 'outage'}
            />
          </div>
        </div>
      </div>

      {/* Audit Log */}
      <div className="surface-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-[#F4F7FB]">
            Immutable Security Audit Log ({filteredAudits.length})
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter action, actor, resource..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#070B14] border border-slate-800 text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
            />
          </div>
        </div>
        <div className="divide-y divide-slate-800/60 max-h-80 overflow-y-auto">
          {filteredAudits.map((log: {
            id: number;
            action: string;
            actorEmail: string;
            resourceType: string;
            resourceId: string;
            createdAt: string;
          }) => (
            <div
              key={log.id}
              className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-[#142033]/40 transition-colors"
            >
              <div className="min-w-0 truncate">
                <span className="font-mono text-[#22D3EE]">{log.action}</span>
                <span className="text-[#64748B] mx-2">·</span>
                <span className="text-[#F4F7FB]">
                  {log.resourceType} #{log.resourceId}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[#9BAEC5] shrink-0">
                {log.actorEmail} · {formatRelativeTime(log.createdAt)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </PageTransition>
  );
}
