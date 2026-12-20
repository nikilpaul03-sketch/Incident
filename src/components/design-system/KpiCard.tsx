import type { LucideIcon } from 'lucide-react';

interface KpiCardProps {
  label: string;
  value: string | number;
  delta?: string;
  deltaTrend?: 'up' | 'down' | 'neutral';
  icon?: LucideIcon;
  iconColor?: string;
}

export function KpiCard({
  label,
  value,
  delta,
  deltaTrend = 'neutral',
  icon: Icon,
  iconColor = '#2563EB',
}: KpiCardProps) {
  const deltaColor =
    deltaTrend === 'up' ? '#166534' : deltaTrend === 'down' ? '#B42318' : '#52525B';

  return (
    <div className="surface-panel rounded-xl p-5 border border-[#DCD7CC]">
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#52525B] uppercase tracking-wider">{label}</p>
          <p className="font-display text-2xl font-semibold text-[#18181B] tabular-nums mt-0.5">
            {value}
          </p>
          {delta && (
            <p
              className={`text-[11px] font-medium mt-1 tabular-nums ${
                deltaTrend === 'up'
                  ? 'text-[#166534]'
                  : deltaTrend === 'down'
                    ? 'text-[#B42318]'
                    : 'text-[#52525B]'
              }`}
            >
              {delta}
            </p>
          )}
        </div>
        {Icon && (
          <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: `${iconColor}18` }}>
            <Icon className="w-5 h-5" style={{ color: iconColor }} aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  );
}
