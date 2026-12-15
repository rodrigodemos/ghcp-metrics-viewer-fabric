import { Decimal, parsePayload, valueAmount, valueSchema, type CostRow, type DashboardData, type Envelope, type Status } from '@metrics/shared';

export type DisplayRow = Record<string, string>;
export const metricFields = ['user_initiated_interaction_count', 'code_generation_activity_count',
  'code_acceptance_activity_count', 'loc_added_sum', 'loc_deleted_sum'] as const;

export function exactSum(values: unknown[]): string | null {
  const known = values.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
  if (!known.length || known.length !== values.length) return null;
  return known.reduce<Decimal>((a, v) => a.plus(String(v)), new Decimal(0)).toFixed();
}

export function payloadRows(rows: Envelope[]): Record<string, unknown>[] {
  return rows.map((row) => ({ ...parsePayload(row), date: row.date }));
}

export function scopeSummary(data: DashboardData): DisplayRow {
  const daily = payloadRows(data.rows.usage_scope_day).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const last = daily.at(-1);
  const users = payloadRows(data.rows.usage_user_day);
  const ids = new Set(users.map((r) => r.user_id).filter((v) => v !== null && v !== undefined));
  return {
    'Observed users in period': ids.size ? String(ids.size) : 'Unavailable',
    'Latest daily active users': last?.daily_active_users == null ? 'Unavailable' : String(last.daily_active_users),
    'Latest monthly active users': last?.monthly_active_users == null ? 'Unavailable' : String(last.monthly_active_users),
    Interactions: exactSum(daily.map((r) => r.user_initiated_interaction_count)) ?? 'Unavailable',
    'Generated activities': exactSum(daily.map((r) => r.code_generation_activity_count)) ?? 'Unavailable',
    'LOC added': exactSum(daily.map((r) => r.loc_added_sum)) ?? 'Unavailable',
  };
}

export function breakdown(data: DashboardData, type: string, dimension: string, filter?: (r: Record<string, unknown>) => boolean): DisplayRow[] {
  const rows = payloadRows(data.rows.usage_breakdown_day).filter((r) =>
    r.scope === 'enterprise' && r.breakdown_type === type && (!filter || filter(r)));
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = String(row[dimension] ?? 'Unknown');
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups].map(([key, group]) => Object.fromEntries([
    [dimension, key], ...metricFields.map((f) => [f, exactSum(group.map((r) => r[f])) ?? 'Unavailable']),
  ]));
}

export function userSummary(data: DashboardData): DisplayRow[] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of payloadRows(data.rows.usage_user_day)) {
    const key = String(row.user_id);
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups].map(([id, rows]) => ({
    user: String(rows.at(-1)?.user_login ?? id),
    'Observed days': String(new Set(rows.map((r) => r.date)).size),
    ...Object.fromEntries(metricFields.map((f) => [f, exactSum(rows.map((r) => r[f])) ?? 'Unavailable'])),
  }));
}

export function teamSummary(data: DashboardData): DisplayRow[] {
  const users = new Map(data.rows.usage_user_day.map((r) => {
    const payload = parsePayload(r);
    return [`${r.date}:${payload.user_id}`, payload] as const;
  }));
  const teams = new Map<string, Map<string, Record<string, unknown>>>();
  for (const r of data.rows.team_membership_day) {
    const payload = parsePayload(r);
    const reported = payload.teams;
    if (!Array.isArray(reported)) continue;
    for (const raw of reported) {
      if (!raw || typeof raw !== 'object') continue;
      const team = raw as Record<string, unknown>;
      const key = String(team.team_id ?? team.id ?? team.slug ?? 'Unknown');
      const group = teams.get(key) ?? new Map<string, Record<string, unknown>>();
      const user = users.get(`${r.date}:${payload.user_id}`);
      if (user) group.set(`${r.date}:${payload.user_id}`, user);
      teams.set(key, group);
    }
  }
  return [...teams].map(([team, members]) => ({
    team,
    'Observed users': String(new Set([...members.values()].map((r) => r.user_id)).size),
    Interactions: exactSum([...members.values()].map((r) => r.user_initiated_interaction_count)) ?? 'Unavailable',
  }));
}

export interface Attribution {
  available: boolean;
  selectedCosts: CostRow[];
  credits: string;
  usd: string;
  unassigned: string;
  unassignedUsd: string;
  coverage: string | null;
  projects: DisplayRow[];
}
export function bookedVersions(data: DashboardData, since: string, until: string) {
  return data.accountingPublications.flatMap((row) => {
    const state = parsePayload(row);
    if (state.status !== 'complete' || typeof state.period !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(state.period) ||
        state.period + '-01' !== since || row.date !== until ||
        state.accounting_version !== row.batch_id) return [];
    const end = new Date(state.period + '-01T00:00:00Z');
    end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    if (end.toISOString().slice(0, 10) !== until) return [];
    return [{ version: row.batch_id, label: `${state.period} / ${String((state.approval as Record<string, unknown>)?.approval_reference ?? row.batch_id)}`,
      metadata: state }];
  });
}
export function attribution(data: DashboardData, since: string, until: string, status: Status = 'measured', valueStatus: Status = 'estimated', version = 'current'): Attribution {
  const costs = (status === 'booked' ? data.bookedCosts : data.costs)
    .filter((r) => r.status === status && r.accounting_version === version && r.date >= since && r.date <= until);
  const available = status === 'booked' ? bookedVersions(data, since, until).some((v) => v.version === version)
    : version === 'current' && (status === 'measured' ? data.publications.length > 0 : costs.length > 0);
  if (!available) return { available: false, selectedCosts: [], credits: 'Unavailable', usd: 'Unavailable',
    unassigned: 'Unavailable', unassignedUsd: 'Unavailable', coverage: null, projects: [] };
  const credits = new Decimal(exactSum(costs.map((r) => r.credits)) ?? '0');
  const unassigned = new Decimal(exactSum(costs.filter((r) => r.project_id === 'UNASSIGNED').map((r) => r.credits)) ?? '0');
  const valueRows = new Map<string, Record<string, unknown>>();
  for (const row of [...data.rows.value_fact].sort((a, b) => a.date.localeCompare(b.date))) {
    const value = parsePayload(row);
    if (value.status === valueStatus) valueRows.set(`${value.project_id}:${value.period}`, value);
  }
  const projects = new Set([...costs.map((r) => r.project_id), ...[...valueRows.values()].map((r) => String(r.project_id))]);
  const fullPeriod = since.endsWith('-01') &&
    new Date(Date.parse(until) + 86400000).toISOString().slice(8, 10) === '01';
  return {
    available: true, selectedCosts: costs,
    credits: credits.toFixed(),
    usd: exactSum(costs.map((r) => r.usd)) ?? '0',
    unassigned: unassigned.toFixed(),
    unassignedUsd: exactSum(costs.filter((r) => r.project_id === 'UNASSIGNED').map((r) => r.usd)) ?? '0',
    coverage: credits.isZero() ? null : credits.minus(unassigned).div(credits).times(100).toFixed(2),
    projects: [...projects].sort().map((project) => {
      const projectCosts = costs.filter((r) => r.project_id === project);
      const usd = exactSum(projectCosts.map((r) => r.usd));
      const values = [...valueRows.values()].filter((r) => r.project_id === project);
      const months = new Set(data.publications.filter((r) => r.date >= since && r.date <= until).map((r) => r.date.slice(0, 7)));
      const matching = values.filter((r) => months.has(String(r.period)));
      const completeValue = fullPeriod && matching.length === months.size && months.size > 0;
      const value = completeValue ? exactSum(matching.map((r) => valueAmount(valueSchema.parse({
        project_id: r.project_id, period: r.period, baseline_hours: r.baseline_hours,
        actual_hours: r.actual_hours, rate: r.rate, status: r.status,
      })))) : null;
      // Unknown project cost is not zero merely because attribution is unavailable.
      const net = value !== null && usd !== null ? new Decimal(value).minus(usd).toFixed() : null;
      return {
        Project: project, Credits: exactSum(projectCosts.map((r) => r.credits)) ?? 'Unavailable',
        'AI cost USD': usd ?? 'Unavailable', 'Value USD': value ?? 'Unavailable / partial period',
        'Net value USD': net ?? 'Unavailable',
      };
    }),
  };
}
