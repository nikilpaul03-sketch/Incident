interface StatusBadgeProps {
  status: string;
  size?: 'sm' | 'md';
}

export function StatusBadge({ status, size = 'sm' }: StatusBadgeProps) {
  const styles: Record<string, { bg: string; text: string; border: string }> = {
    open: { bg: '#FEF2F2', text: '#B42318', border: '#FECACA' },
    investigating: { bg: '#FFFBEB', text: '#A15C07', border: '#FDE68A' },
    mitigated: { bg: '#EFF6FF', text: '#1D4ED8', border: '#BFDBFE' },
    resolved: { bg: '#ECFDF5', text: '#166534', border: '#BBF7D0' },
    closed: { bg: '#F3F4F6', text: '#374151', border: '#D1D5DB' },
    healthy: { bg: '#ECFDF5', text: '#166534', border: '#BBF7D0' },
    degraded: { bg: '#FFFBEB', text: '#A15C07', border: '#FDE68A' },
    outage: { bg: '#FEF2F2', text: '#B42318', border: '#FECACA' },
  };

  const style = styles[status.toLowerCase()] ?? styles.open;
  const padding = size === 'sm' ? 'px-2 py-0.5' : 'px-2.5 py-1';
  const textSize = size === 'sm' ? 'text-[11px]' : 'text-xs';

  return (
    <span
      className={`inline-flex items-center rounded-full ${padding} border ${textSize} font-medium whitespace-nowrap`}
      style={{
        backgroundColor: style.bg,
        color: style.text,
        borderColor: style.border,
      }}
    >
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}
