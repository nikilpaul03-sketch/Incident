import { AlertOctagon, AlertTriangle, CheckCircle2, Info, MinusCircle } from 'lucide-react';

export function SeverityIndicator({ severity }: { severity: string }) {
  const s = severity.toLowerCase();
  const tone =
    s === 'critical'
      ? 'bg-red-50 text-red-800 border-red-200'
      : s === 'high'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : s === 'medium'
          ? 'bg-blue-50 text-blue-800 border-blue-200'
          : 'bg-stone-100 text-stone-700 border-stone-200';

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
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-mono text-[11px] font-medium tracking-tight whitespace-nowrap ${tone}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function StatusText({ status }: { status: string }) {
  const s = status.toLowerCase();
  const tone =
    s === 'resolved' ||
    s === 'worked' ||
    s === 'healthy' ||
    s === 'approved' ||
    s === 'connected' ||
    s === 'succeeded' ||
    s === 'closed'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : s === 'investigating' ||
          s === 'mitigated' ||
          s === 'degraded' ||
          s === 'local_mode' ||
          s === 'partial'
        ? 'bg-blue-50 text-blue-800 border-blue-200'
        : s === 'failed' ||
            s === 'rejected' ||
            s === 'outage' ||
            s === 'disconnected' ||
            s === 'open_circuit'
          ? 'bg-red-50 text-red-800 border-red-200'
          : 'bg-amber-50 text-amber-800 border-amber-200';

  const label = status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${tone}`}>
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
      ? 'text-blue-700'
      : r === 'admin'
        ? 'text-indigo-700'
        : r === 'engineer'
          ? 'text-teal-700'
          : 'text-stone-600';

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
