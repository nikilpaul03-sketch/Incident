import { AlertOctagon, AlertTriangle, CheckCircle2, Info, MinusCircle } from 'lucide-react';

export function SeverityIndicator({ severity }: { severity: string }) {
  const s = severity.toLowerCase();
  const color =
    s === 'critical'
      ? 'text-[#F87171]'
      : s === 'high'
        ? 'text-[#FBBF24]'
        : s === 'medium'
          ? 'text-[#22D3EE]'
          : 'text-[#9BAEC5]';

  const label =
    s === 'critical'
      ? 'Critical'
      : s === 'high'
        ? 'High'
        : s === 'medium'
          ? 'Medium'
          : 'Low';

  const Icon =
    s === 'critical'
      ? AlertOctagon
      : s === 'high'
        ? AlertTriangle
        : s === 'medium'
          ? Info
          : MinusCircle;

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium tracking-tight whitespace-nowrap ${color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function StatusText({ status }: { status: string }) {
  const s = status.toLowerCase();
  const color =
    s === 'resolved' ||
    s === 'worked' ||
    s === 'healthy' ||
    s === 'approved' ||
    s === 'connected' ||
    s === 'succeeded' ||
    s === 'closed'
      ? 'text-[#34D399]'
      : s === 'investigating' ||
          s === 'mitigated' ||
          s === 'degraded' ||
          s === 'local_mode' ||
          s === 'partial'
        ? 'text-[#22D3EE]'
        : s === 'failed' ||
            s === 'rejected' ||
            s === 'outage' ||
            s === 'disconnected' ||
            s === 'open_circuit'
          ? 'text-[#F87171]'
          : 'text-[#FBBF24]';

  const label = status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${color}`}>
      {s === 'resolved' || s === 'worked' || s === 'approved' || s === 'healthy' || s === 'connected' ? (
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
      ) : null}
      <span>{label}</span>
    </span>
  );
}

export function RoleText({ role }: { role: string }) {
  const r = role.toLowerCase();
  const color =
    r === 'owner'
      ? 'text-[#22D3EE]'
      : r === 'admin'
        ? 'text-[#3B82F6]'
        : r === 'engineer'
          ? 'text-[#2DD4BF]'
          : 'text-[#9BAEC5]';

  const label = r.charAt(0).toUpperCase() + r.slice(1);
  return <span className={`font-mono text-xs font-medium whitespace-nowrap ${color}`}>{label}</span>;
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '—';
  const diffMs = Date.now() - ts;
  if (diffMs < 0) {
    const futureHrs = Math.ceil(Math.abs(diffMs) / 3600000);
    if (futureHrs < 24) return `in ${futureHrs}h`;
    return `in ${Math.ceil(futureHrs / 24)}d`;
  }
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
