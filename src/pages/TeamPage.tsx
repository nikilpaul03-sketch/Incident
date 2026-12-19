import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailPlus, Plus, Server, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { RoleText, StatusText, formatRelativeTime } from '../components/StatusText.tsx';

type RoleOption = 'owner' | 'admin' | 'engineer' | 'member';

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'U';
}

export function TeamPage() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const myRole = profile?.membership.role ?? 'member';
  const isOwner = myRole === 'owner';
  const isAdminOrOwner = myRole === 'owner' || myRole === 'admin';

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'engineer' | 'member'>('engineer');
  const [serviceName, setServiceName] = useState('');
  const [serviceTier, setServiceTier] = useState<'tier-0' | 'tier-1' | 'tier-2'>('tier-1');
  const [serviceChannel, setServiceChannel] = useState('#ops-oncall');

  const { data, isLoading } = useQuery({
    queryKey: ['team'],
    queryFn: api.getTeam,
  });

  const { data: invitesData } = useQuery({
    queryKey: ['invitations'],
    queryFn: api.getInvitations,
    enabled: isAdminOrOwner,
  });

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: RoleOption }) =>
      api.updateMemberRole(userId, role),
    onSuccess: () => {
      pushToast('Member role updated and recorded in the audit log.', 'success');
      queryClient.invalidateQueries({ queryKey: ['team'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Role update failed.', 'error'),
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.createInvitation({ email: inviteEmail.trim(), role: inviteRole }),
    onSuccess: () => {
      setInviteEmail('');
      pushToast('Invitation created. Verified Google Sign-In joins automatically.', 'success');
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Invitation failed.', 'error'),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: number) => api.revokeInvitation(id),
    onSuccess: () => {
      pushToast('Invitation revoked.', 'success');
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Revoke failed.', 'error'),
  });

  const createServiceMutation = useMutation({
    mutationFn: () =>
      api.createService({
        name: serviceName.trim(),
        tier: serviceTier,
        escalationChannel: serviceChannel.trim() || '#ops-oncall',
      }),
    onSuccess: () => {
      setServiceName('');
      pushToast('Service added to ownership registry.', 'success');
      queryClient.invalidateQueries({ queryKey: ['team'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Failed to create service.', 'error'),
  });

  const updateServiceHealthMutation = useMutation({
    mutationFn: ({ id, healthStatus }: { id: number; healthStatus: string }) =>
      api.updateService(id, { healthStatus }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team'] });
      pushToast('Service health status updated.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Update failed.', 'error'),
  });

  const deleteServiceMutation = useMutation({
    mutationFn: (id: number) => api.deleteService(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team'] });
      pushToast('Service removed from ownership registry.', 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : 'Delete failed.', 'error'),
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-9 w-72 rounded-lg bg-[#111C2C]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 rounded-xl bg-[#111C2C] border border-slate-800/60" />
          <div className="lg:col-span-5 h-72 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        </div>
      </div>
    );
  }

  return (
    <PageTransition className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F7FB]">
            Team &amp; Settings
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-1">
            Manage teammates, access, and the services your team supports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/settings" className="inline-flex items-center min-h-[40px] px-3 rounded-lg border border-slate-700/80 text-sm text-[#C7D2E0] hover:border-[#22D3EE]/50">
            Workspace settings
          </Link>
          <Link to="/app/security" className="inline-flex items-center min-h-[40px] px-3 rounded-lg border border-slate-700/80 text-sm text-[#C7D2E0] hover:border-[#22D3EE]/50">
            Security &amp; activity
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          {/* Members */}
          <div className="surface-panel rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB] flex items-center gap-2">
                <Users className="w-4 h-4 text-[#22D3EE]" />
                <span>Team members ({data.members?.length ?? 0})</span>
              </h2>
              <div className="flex items-center gap-2 text-[11px] text-[#9BAEC5]">
                <span>Your role:</span>
                <RoleText role={myRole} />
              </div>
            </div>
            <div className="divide-y divide-slate-800/60">
              {(data.members ?? []).map((m: {
                userId: number;
                displayName: string;
                email: string;
                title: string;
                role: RoleOption;
              }) => {
                const canModify =
                  isAdminOrOwner &&
                  m.userId !== profile?.user.id &&
                  (isOwner || (m.role !== 'owner' && m.role !== 'admin'));
                return (
                  <div
                    key={m.userId}
                    className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-[#142033]/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-[#22D3EE]/10 border border-[#22D3EE]/25 text-[#22D3EE] font-display text-xs font-semibold flex items-center justify-center shrink-0">
                        {getInitials(m.displayName)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#F4F7FB] truncate">
                          {m.displayName}
                          {m.userId === profile?.user.id && (
                            <span className="font-mono text-[10px] text-[#64748B] ml-2">(You)</span>
                          )}
                        </p>
                        <p className="text-xs text-[#9BAEC5] truncate">
                          {m.title} · {m.email}
                        </p>
                      </div>
                    </div>
                    {canModify ? (
                      <select
                        value={m.role}
                        disabled={roleMutation.isPending}
                        onChange={(e) =>
                          roleMutation.mutate({
                            userId: m.userId,
                            role: e.target.value as RoleOption,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                      >
                        {isOwner && <option value="owner">Owner</option>}
                        {isOwner && <option value="admin">Admin</option>}
                        <option value="engineer">Engineer</option>
                        <option value="member">Member (Read-Only)</option>
                      </select>
                    ) : (
                      <RoleText role={m.role} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Invitations */}
          {isAdminOrOwner && (
            <div className="surface-panel rounded-xl p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[#F4F7FB] flex items-center gap-2">
                <MailPlus className="w-4 h-4 text-[#22D3EE]" />
                <span>Invite Team Member</span>
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  inviteMutation.mutate();
                }}
                className="flex flex-wrap gap-2.5"
              >
                <input
                  required
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="engineer@company.com"
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'engineer' | 'member')}
                  className="px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] focus:outline-none focus:border-[#22D3EE]"
                >
                  <option value="member">Member (Read-Only)</option>
                  <option value="engineer">Engineer</option>
                  {isOwner && <option value="admin">Admin</option>}
                </select>
                <button
                  type="submit"
                  disabled={inviteMutation.isPending}
                  className="px-4 py-2 rounded-lg bg-[#22D3EE] hover:bg-[#2DD4BF] text-[#070B14] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  Send Invite
                </button>
              </form>

              {(invitesData?.invitations ?? []).length === 0 ? (
                <p className="text-xs text-[#64748B] pt-1">No active invitations.</p>
              ) : (
                <div className="divide-y divide-slate-800/60 pt-2">
                  {(invitesData?.invitations ?? []).map((inv: {
                    id: number;
                    email: string;
                    role: string;
                    status: string;
                    expiresAt: string;
                  }) => (
                    <div key={inv.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="text-[#F4F7FB] truncate">{inv.email}</p>
                        <p className="font-mono text-[11px] text-[#64748B] capitalize">
                          {inv.role} · {inv.status} · expires {formatRelativeTime(inv.expiresAt)}
                        </p>
                      </div>
                      {inv.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => revokeMutation.mutate(inv.id)}
                          className="px-2.5 py-1 rounded border border-[#F87171]/35 text-[#F87171] hover:bg-[#F87171]/10 text-[11px] cursor-pointer transition-colors"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Service Ownership */}
        <div className="lg:col-span-5 surface-panel rounded-xl overflow-hidden self-start">
          <div className="px-6 py-4 border-b border-slate-800/80">
            <h2 className="font-display text-sm font-semibold text-[#F4F7FB] flex items-center gap-2">
              <Server className="w-4 h-4 text-[#2DD4BF]" />
              <span>Services ({data.services?.length ?? 0})</span>
            </h2>
          </div>

          {isAdminOrOwner && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createServiceMutation.mutate();
              }}
              className="p-4 border-b border-slate-800/80 space-y-2.5 bg-[#0A1020]/70"
            >
              <input
                required
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                placeholder="Service name (e.g. billing-worker)"
                className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] placeholder:text-[#64748B] focus:outline-none focus:border-[#22D3EE]"
              />
              <div className="flex gap-2">
                <select
                  value={serviceTier}
                  onChange={(e) => setServiceTier(e.target.value as 'tier-0' | 'tier-1' | 'tier-2')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB]"
                >
                  <option value="tier-0">tier-0</option>
                  <option value="tier-1">tier-1</option>
                  <option value="tier-2">tier-2</option>
                </select>
                <input
                  value={serviceChannel}
                  onChange={(e) => setServiceChannel(e.target.value)}
                  placeholder="#ops-oncall"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#070B14] border border-slate-700/80 text-xs text-[#F4F7FB] placeholder:text-[#64748B]"
                />
                <button
                  type="submit"
                  disabled={createServiceMutation.isPending}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#22D3EE] hover:bg-[#2DD4BF] text-[#070B14] text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-800/60">
            {(data.services ?? []).map((svc: {
              id: number;
              name: string;
              tier: string;
              escalationChannel: string;
              healthStatus: string;
            }) => (
              <div
                key={svc.id}
                className="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-[#142033]/40 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-mono text-xs text-[#F4F7FB] truncate">{svc.name}</p>
                  <p className="text-[11px] text-[#64748B]">
                    {svc.tier} · {svc.escalationChannel}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isAdminOrOwner ? (
                    <>
                      <select
                        value={svc.healthStatus}
                        onChange={(e) =>
                          updateServiceHealthMutation.mutate({
                            id: svc.id,
                            healthStatus: e.target.value,
                          })
                        }
                        className="px-2 py-1 rounded bg-[#070B14] border border-slate-700/80 text-[11px] text-[#F4F7FB]"
                      >
                        <option value="healthy">healthy</option>
                        <option value="degraded">degraded</option>
                        <option value="outage">outage</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => deleteServiceMutation.mutate(svc.id)}
                        aria-label={`Remove ${svc.name}`}
                        className="p-1 text-[#64748B] hover:text-[#F87171] cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <StatusText status={svc.healthStatus} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
