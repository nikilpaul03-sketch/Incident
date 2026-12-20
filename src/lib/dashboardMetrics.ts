const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DashboardIncidentMetrics {
  totalIncidents: number;
  activeIncidents: number;
  criticalIncidents: number;
  investigatingIncidents: number;
  resolvedIncidents: number;
  severityCounts: Array<{ severity: string; count: number }>;
  incidentTrend: Array<{ date: string; label: string; count: number }>;
}

export function buildDashboardIncidentMetrics(
  incidents: Array<{ severity: string; status: string; createdAt: Date | string }>,
  now = new Date(),
): DashboardIncidentMetrics {
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const firstDay = startOfToday - 13 * DAY_MS;
  const trend = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(firstDay + index * DAY_MS);
    const key = date.toISOString().slice(0, 10);
    return {
      date: key,
      label: date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }),
      count: 0,
    };
  });
  const trendByDate = new Map(trend.map((entry) => [entry.date, entry]));
  const severityTotals = new Map<string, number>(SEVERITIES.map((severity) => [severity, 0]));
  let activeIncidents = 0;
  let criticalIncidents = 0;
  let investigatingIncidents = 0;
  let resolvedIncidents = 0;

  for (const incident of incidents) {
    if (severityTotals.has(incident.severity)) {
      severityTotals.set(
        incident.severity,
        (severityTotals.get(incident.severity) ?? 0) + 1,
      );
    }

    if (incident.status === 'resolved') {
      resolvedIncidents += 1;
    } else {
      activeIncidents += 1;
      if (incident.severity === 'critical') criticalIncidents += 1;
    }
    if (incident.status === 'investigating') investigatingIncidents += 1;

    const createdAt = new Date(incident.createdAt);
    if (!Number.isFinite(createdAt.getTime())) continue;
    const day = createdAt.toISOString().slice(0, 10);
    const trendEntry = trendByDate.get(day);
    if (trendEntry) trendEntry.count += 1;
  }

  return {
    totalIncidents: incidents.length,
    activeIncidents,
    criticalIncidents,
    investigatingIncidents,
    resolvedIncidents,
    severityCounts: SEVERITIES.map((severity) => ({
      severity,
      count: severityTotals.get(severity) ?? 0,
    })),
    incidentTrend: trend,
  };
}
