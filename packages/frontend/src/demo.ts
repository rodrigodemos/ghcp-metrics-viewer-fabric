import { parsePayload, type Controls, type DashboardData, type Envelope, type AnalyticsTable } from '@metrics/shared';

const enterprise = 'synthetic-enterprise';
const days = ['2026-01-01', '2026-01-02'];
function row(day: string, key: string, payload: Record<string, unknown>): Envelope {
  return { date: day, enterprise, batch_id: `synthetic-${day}`, row_key: `${day}-${key}`, payload: JSON.stringify(payload) };
}
const tables: AnalyticsTable[] = ['usage_scope_day', 'usage_user_day', 'usage_breakdown_day', 'usage_repo_day',
  'team_membership_day', 'billing_credit_day', 'value_fact'];
const rows = Object.fromEntries(tables.map((t) => [t, []])) as unknown as DashboardData['rows'];
for (const day of days) {
  rows.usage_scope_day.push(row(day, 'scope', { day, daily_active_users: 2, monthly_active_users: 4,
    user_initiated_interaction_count: day.endsWith('01') ? 30 : 42, code_generation_activity_count: 20,
    loc_added_sum: 180, loc_deleted_sum: 30,
    pull_requests: { total_created: 4, total_reviewed: 3, total_merged: 2, total_created_by_copilot: 1 } }));
  for (const [i, user] of ['synthetic-alex', 'synthetic-blair'].entries()) {
    rows.usage_user_day.push(row(day, `user${i}`, { user_id: 100 + i, user_login: user,
      user_initiated_interaction_count: 15 + i, code_generation_activity_count: 10, loc_added_sum: 90 }));
    rows.team_membership_day.push(row(day, `team${i}`, { user_id: 100 + i, teams: [{ team_id: 1, slug: 'synthetic-team' }] }));
  }
  for (const [type, dim, values] of [
    ['totals_by_language_feature', 'language', ['typescript', 'python']],
    ['totals_by_ide', 'ide', ['vscode', 'jetbrains']],
    ['totals_by_model_feature', 'model', ['synthetic-model-a', 'synthetic-model-b']],
  ] as const) {
    for (const [i, name] of values.entries()) rows.usage_breakdown_day.push(row(day, `${type}${i}`, {
      scope: 'enterprise', breakdown_type: type, [dim]: name, feature: i ? 'agent_edit' : 'chat',
      user_initiated_interaction_count: 12 + i, code_generation_activity_count: 8,
      code_acceptance_activity_count: 4, loc_added_sum: 60, loc_deleted_sum: 10,
    }));
  }
  rows.billing_credit_day.push(row(day, 'billing', { user: 'synthetic-alex', product: 'Copilot', model: 'synthetic-model-a',
    grossQuantity: '100', grossAmount: '1', netAmount: '0.9', discountAmount: '0.1',
    tokenInput: '9007199254740993', residual: false }));
}
export const demoData: DashboardData = {
  rows,
  costs: days.map((date) => ({ date, enterprise, batch_id: `synthetic-${date}`, row_key: `${date}-cost`,
    user: 'synthetic-alex', org: null, repo: null, project_id: 'UNASSIGNED', model: 'synthetic-model-a',
    credits: '100', usd: '1', source: 'synthetic', status: 'measured', reason: 'missing_user_repo_activity',
    accounting_version: 'current', period: '2026-01', price: '0.01', lineage: '{}' })),
  bookedCosts: [], accountingPublications: [],
  publications: days.map((day) => row(day, 'publication', {
    as_of: '2026-01-04T06:00:00Z', billing_complete: true, user_detail_complete: false,
    table_counts: Object.fromEntries([...tables.map((table) => [table, rows[table].filter((r) => r.date === day).length]),
      ['ai_cost_fact', 1]]),
    warnings: ['SYNTHETIC DATA ONLY'], sources: { enterprise: 'complete', users: 'complete', repos: 'complete', 'user-teams': 'complete' },
  })),
};
export const demoControls: Controls = { revision: '0', mappings: [], values: [], pricing: [], invoices: [] };

export const demoInvoiceVersion = '550e8400-e29b-41d4-a716-446655440000';
export const demoMonthlyData: DashboardData = structuredClone(demoData);
const fullMonth = Array.from({ length: 31 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
for (const table of tables) {
  const seeds = demoData.rows[table].filter((r) => r.date === days[0]);
  demoMonthlyData.rows[table] = fullMonth.flatMap((day) => seeds.map((seed) =>
    row(day, seed.row_key, { ...parsePayload(seed), day })));
}
demoMonthlyData.costs = fullMonth.map((date) => ({ ...demoData.costs[0]!, date,
  batch_id: `synthetic-${date}`, row_key: `${date}-cost` }));
demoMonthlyData.bookedCosts = demoMonthlyData.costs.map((cost) => ({
  ...cost, status: 'booked', accounting_version: demoInvoiceVersion, batch_id: demoInvoiceVersion,
  row_key: `booked-${cost.date}`, usd: '1.5', price: '0.015', source: 'invoice-reconciled',
  lineage: JSON.stringify({ approval_id: demoInvoiceVersion, base_batch: cost.batch_id,
    base_row: cost.row_key, base_usd: cost.usd, base_price: cost.price, factor: '1.5' }),
}));
demoMonthlyData.publications = fullMonth.map((day) => row(day, 'publication', {
  as_of: '2026-02-04T06:00:00Z', billing_complete: true,
  table_counts: Object.fromEntries([...tables.map((table) => [table,
    demoMonthlyData.rows[table].filter((r) => r.date === day).length]), ['ai_cost_fact', 1]]),
}));
demoMonthlyData.accountingPublications = [{
  ...row('2026-01-31', 'invoice', {
    status: 'complete', period: '2026-01', accounting_version: demoInvoiceVersion, row_count: 31,
    approval: { approval_reference: 'SYNTHETIC-FINANCE-APPROVAL', currency: 'USD', basis: 'copilot-ai-credit-only' },
    configured_usd: '31', invoice_usd: '46.50', booked_usd: '46.5', factor: '1.5',
    credits: '3100', residual_usd: '0', display_rounding_residual_usd: '0',
    source_publications: fullMonth.map((date) => ({ date, batch_id: `synthetic-${date}` })),
  }), batch_id: demoInvoiceVersion,
}];
