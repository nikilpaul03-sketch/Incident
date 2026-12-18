import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Check,
  Database,
  FileKey2,
  Lock,
  Minus,
  Radio,
  Search,
  Server,
  ShieldCheck,
  UserCheck,
  ArrowUpRight,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PageTransition } from '../components/PageTransition.tsx';
import { RoleText, StatusText, formatRelativeTime } from '../components/StatusText.tsx';

interface HealthDeepResponse {
  status?: string;
  databaseConnected?: boolean;
  hindsight?: {
    externalConfigured?: boolean;
    externalReachable?: boolean;
    statusCode?: number;
  };
  circuits?: Record<string, { state?: string; failures?: number }>;
}

const RBAC_MATRIX: Array<{
  capability: string;
  owner: boolean;
  admin: boolean;
  engineer: boolean;
  member: boolean;
}> = [
  { capability: 'View dashboards, incidents, runbooks & analytics', owner: true, admin: true, engineer: true, member: true },
  { capability: 'Create incidents, attach logs & run AI investigator', owner: true, admin: true, engineer: true, member: false },
  { capability: 'Approve remediation actions & retain resolutions', owner: true, admin: true, engineer: true, member: false },
  { capability: 'Create, edit & upload runbooks', owner: true, admin: true, engineer: true, member: false },
  { capability: 'Archive incidents & runbooks (soft-delete)', owner: true, admin: true, engineer: false, member: false },
  { capability: 'Invite members, manage services & edit org policy', owner: true, admin: true, engineer: false, member: false },
  { capability: 'Promote/demote Owners & Admins', owner: true, admin: false, engineer: false, member: false },
];

const SAFEGUARDS = [
  {
    icon: ShieldCheck,
    title: 'Human-in-the-Loop Remediation',
    description: 'AI recommendations remain gated behind explicit engineer approval with rollback notes before execution.',
  },
  {
    icon: Lock,
    title: 'Strict Origin & CORS Enforcement',
    description: 'Production enforces exact HTTPS origin allowlists, rejects null/spoofed origins, and verifies WebSocket upgrades.',
  },
  {
    icon: FileKey2,
    title: 'Server-Side Secrets & Redaction',
    description: 'Gemini and Hindsight API keys stay strictly server-side. Sensitive tokens are redacted before external memory calls.',
  },
  {
    icon: UserCheck,
    title: 'Tenant-Isolated Data Boundaries',
    description: 'Every PostgreSQL query, Hindsight memory bank, and WebSocket room is scoped to the authenticated organization.',
  },
];

function PermissionCell({ allowed }: { allowed: boolean }) {
  return allowed ? (
    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#34D399]/10 text-[#34D399]">
      <Check className="w-3.5 h-3.5" aria-label="Allowed" />
    </span>
  ) : (
    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#64748B]">
      <Minus className="w-3.5 h-3.5" aria-label="Not allowed" />
    </span>
  );
}

export function SecurityPage() {
  const { profile, wsConnected } = useAuth();
  const role = profile?.membership.role ?? 'member';
  const [auditSearch, setAuditSearch] = useState('');

  const { data: settingsData, isLoading: settingsLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const { data: memoryStatus } = useQuery({
    queryKey: ['memory-status'],
    queryFn: api.getMemoryStatus,
  });

  const { data: healthData } = useQuery<HealthDeepResponse>({
    queryKey: ['health-deep'],
    queryFn: async () => {
      const res = await fetch('/api/health?deep=1');
      if (!res.ok) throw new Error('Health probe failed');
      return res.json();
    },
    staleTime: 30000,
  });

  const auditLogs: Array<{
    id: number;
    action: string;
    actorEmail: string;
    resourceType: string;
    resourceId: string;
    createdAt: string;
  }> = settingsData?.auditLogs ?? [];

  const filteredAudits = auditLogs.filter((log) => {
    const q = auditSearch.trim().toLowerCase();
    return (
      !q ||
      log.action.toLowerCase().includes(q) ||
      log.actorEmail.toLowerCase().includes(q) ||
      String(log.resourceType).toLowerCase().includes(q)
    );
  });

  const geminiCircuit = healthData?.circuits?.gemini?.state ?? 'unknown';
  const hindsightCircuit = healthData?.circuits?.hindsight_cloud?.state ?? 'unknown';
  const dbHealthy = healthData?.databaseConnected;
  const externalReachable = Boolean(
    memoryStatus?.connectivity?.externalReachable ?? healthData?.hindsight?.externalReachable,
  );

  return (
    <PageTransition className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F7FB]">
            Security &amp; Governance
          </h1>
          <p className="text-sm text-[#9BAEC5] mt-1">
            Authentication posture, provider circuit health, 4-tier RBAC permissions, and immutable audit trail
          </p>
        </div>
        <Link
          to="/app/settings"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700/80 hover:border-[#22D3EE]/50 text-xs font-medium text-[#F4F7FB] transition-colors"
        >
          <span>Governance Policy</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-[#22D3EE]" />
        </Link>
      </div>

      {/* Live Posture Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="surface-panel rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Session Auth</span>
            <ShieldCheck className="w-4 h-4 text-[#22D3EE]" />
          </div>
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-semibold text-[#F4F7FB]">Google / Firebase</span>
            <RoleText role={role} />
          </div>
          <p className="font-mono text-[11px] text-[#64748B] truncate">
            {profile?.user.email ?? 'Authenticated'}
          </p>
        </div>

        <div className="surface-panel rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Realtime Stream</span>
            <Radio className="w-4 h-4 text-[#2DD4BF]" />
          </div>
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-semibold text-[#F4F7FB]">WebSocket</span>
            <StatusText status={wsConnected ? 'connected' : 'degraded'} />
          </div>
          <p className="font-mono text-[11px] text-[#64748B]">
            Token + origin handshake
          </p>
        </div>

        <div className="surface-panel rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Cloud SQL DB</span>
            <Database className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-semibold text-[#F4F7FB]">PostgreSQL</span>
            <StatusText
              status={
                dbHealthy === undefined ? 'degraded' : dbHealthy ? 'connected' : 'outage'
              }
            />
          </div>
          <p className="font-mono text-[11px] text-[#64748B]">
            Org-scoped Drizzle ORM
          </p>
        </div>

        <div className="surface-panel rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#9BAEC5]">
            <span>Human Approval Gate</span>
            <Lock className="w-4 h-4 text-[#34D399]" />
          </div>
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-semibold text-[#F4F7FB]">
              {settingsData?.organization?.requireHumanApproval === false ? 'Optional' : 'Enforced'}
            </span>
            <StatusText
              status={settingsData?.organization?.requireHumanApproval === false ? 'degraded' : 'resolved'}
            />
          </div>
          <p className="font-mono text-[11px] text-[#64748B]">
            Before any remediation runs
          </p>
        </div>
      </div>

      {/* External Provider & Circuit Breakers */}
      <div className="surface-panel rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
              Provider Connectivity &amp; Circuit Breakers
            </h2>
            <p className="text-xs text-[#9BAEC5] mt-0.5">
              Server-side probes reflecting real upstream availability
            </p>
          </div>
          <Server className="w-4 h-4 text-[#64748B]" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="surface-recessed rounded-lg p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F4F7FB]">Hindsight Cloud API</p>
              <p className="font-mono text-[11px] text-[#64748B] truncate mt-0.5">
                Bank: {memoryStatus?.bankId ?? profile?.organization.hindsightBankId ?? '—'} · Circuit: {hindsightCircuit}
              </p>
            </div>
            <StatusText status={externalReachable ? 'connected' : 'degraded'} />
          </div>

          <div className="surface-recessed rounded-lg p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F4F7FB]">Gemini Reasoning Engine</p>
              <p className="font-mono text-[11px] text-[#64748B] truncate mt-0.5">
                Server-side key proxy · Circuit: {geminiCircuit}
              </p>
            </div>
            <StatusText
              status={
                settingsData?.runtimeFlags?.geminiConfigured ? 'connected' : 'outage'
              }
            />
          </div>
        </div>
      </div>

      {/* Safeguards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {SAFEGUARDS.map(({ icon: Icon, title, description }) => (
          <div key={title} className="surface-panel rounded-xl p-5 flex items-start gap-4">
            <div className="w-9 h-9 rounded-lg bg-[#22D3EE]/10 border border-[#22D3EE]/20 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-[#22D3EE]" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-sm font-semibold text-[#F4F7FB]">{title}</h3>
              <p className="text-xs text-[#9BAEC5] leading-relaxed">{description}</p>
            </div>
          </div>
        ))}
      </div>

      {/* RBAC Matrix */}
      <div className="surface-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
              4-Tier Role Permission Matrix
            </h2>
            <p className="text-xs text-[#9BAEC5] mt-0.5">
              Enforced server-side on every API route for your workspace
            </p>
          </div>
          <Link
            to="/app/team"
            className="text-xs text-[#22D3EE] hover:text-[#2DD4BF] font-medium transition-colors"
          >
            Manage Team Roles &rarr;
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-[#9BAEC5] bg-[#0A1020]/60">
                <th className="py-3 px-6 font-medium">Capability</th>
                <th className="py-3 px-4 font-mono font-medium text-center text-[#22D3EE]">Owner</th>
                <th className="py-3 px-4 font-mono font-medium text-center text-[#3B82F6]">Admin</th>
                <th className="py-3 px-4 font-mono font-medium text-center text-[#2DD4BF]">Engineer</th>
                <th className="py-3 px-4 font-mono font-medium text-center text-[#9BAEC5]">Member</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {RBAC_MATRIX.map((row) => (
                <tr key={row.capability} className="hover:bg-[#142033]/50 transition-colors">
                  <td className="py-3 px-6 text-[#F4F7FB]">{row.capability}</td>
                  <td className="py-3 px-4 text-center"><PermissionCell allowed={row.owner} /></td>
                  <td className="py-3 px-4 text-center"><PermissionCell allowed={row.admin} /></td>
                  <td className="py-3 px-4 text-center"><PermissionCell allowed={row.engineer} /></td>
                  <td className="py-3 px-4 text-center"><PermissionCell allowed={row.member} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit Trail */}
      <div className="surface-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F7FB]">
              Immutable Security Audit Log ({filteredAudits.length})
            </h2>
            <p className="text-xs text-[#9BAEC5] mt-0.5">
              Recent workspace configuration, RBAC, and incident state mutations
            </p>
          </div>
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
        {settingsLoading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-8 rounded bg-[#142033]" />
            ))}
          </div>
        ) : filteredAudits.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-[#64748B]">
            No audit entries match your filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/60 max-h-96 overflow-y-auto">
            {filteredAudits.map((log) => (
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
        )}
      </div>
    </PageTransition>
  );
}
