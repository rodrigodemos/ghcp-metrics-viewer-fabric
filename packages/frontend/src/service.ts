import { RayfinClient, resolveRayfinConfig } from '@microsoft/rayfin-client';
import { browserSession } from '@microsoft/rayfin-auth';
import { connectorsService } from '@microsoft/rayfin-connectors';
import { functionsService } from '@microsoft/rayfin-functions';
import { connectorConfig, type AnalyticsSchema, costFields, envelopeFields } from '@metrics/data/analytics';
import { controlConnectorConfig, type ControlSchema } from '@metrics/data/controls';
import type { AppFunctionsSchema } from '../../functions/src/types.js';
import {
  type AnalyticsTable, type Controls, type CostRow, type DashboardData,
  type Envelope, type ControlKind, type ControlRow, parsePayload, statusSchema, controlSnapshotSchema, validateControls,
} from '@metrics/shared';

export async function createClient() {
  const resolved = await resolveRayfinConfig({
    apiUrl: import.meta.env.VITE_RAYFIN_API_URL,
    publishableKey: import.meta.env.VITE_RAYFIN_PUBLISHABLE_KEY,
    workspaceId: import.meta.env.VITE_FABRIC_WORKSPACE_ID,
    itemId: import.meta.env.VITE_FABRIC_ITEM_ID,
    portalUrl: import.meta.env.VITE_FABRIC_PORTAL_URL,
  });
  if (typeof resolved.baseUrl !== 'string' || !resolved.publishableKey ||
      !resolved.runtimeConfig.workspaceId || !resolved.runtimeConfig.itemId || !resolved.runtimeConfig.portalUrl) {
    throw new Error('Fabric app is not bound. Complete the separately approved deployment setup. Use preview:synthetic for offline sample data.');
  }
  return RayfinClient.create({
    ...resolved,
    baseUrl: resolved.baseUrl,
    publishableKey: resolved.publishableKey,
    auth: browserSession({ storage: true }),
    services: {
      connectors: connectorsService<{ analytics: AnalyticsSchema; controls: ControlSchema }>({
        configs: { analytics: connectorConfig, controls: controlConnectorConfig },
      }),
      functions: functionsService<AppFunctionsSchema>(),
    },
  });
}
export type AppClient = Awaited<ReturnType<typeof createClient>>;

interface Page<T> { items: T[]; hasNextPage: boolean; endCursor?: string | null }
interface Pager<T> { executePaginated(): Promise<Page<T>>; after(cursor: string): Pager<T> }
export async function readAll<T>(initial: Pager<T>, limit = 100000): Promise<T[]> {
  const rows: T[] = [];
  const cursors = new Set<string>();
  let query = initial;
  for (;;) {
    const page = await query.executePaginated();
    rows.push(...page.items);
    if (rows.length > limit) throw new Error('Query exceeds interactive row limit; narrow the date range');
    if (!page.hasNextPage) return rows;
    if (!page.endCursor || cursors.has(page.endCursor)) throw new Error('Invalid or repeated connector page cursor');
    cursors.add(page.endCursor);
    query = initial.after(page.endCursor);
  }
}

export function selectPublished<T extends Pick<Envelope, 'date' | 'batch_id' | 'row_key'>>(
  rows: T[], publications: Envelope[], table: string,
): T[] {
  const selected = new Map<string, { batch: string; expected: number }>();
  for (const publication of publications) {
    if (selected.has(publication.date)) throw new Error(`Multiple selected publications for ${publication.date}`);
    const payload = parsePayload(publication);
    const counts = payload.table_counts;
    const count = counts && typeof counts === 'object' && !Array.isArray(counts)
      ? (counts as Record<string, unknown>)[table] : undefined;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || payload.billing_complete !== true) {
      throw new Error(`Incomplete publication metadata for ${publication.date}/${table}`);
    }
    selected.set(publication.date, { batch: publication.batch_id, expected: count });
  }
  const output = rows.filter((r) => selected.get(r.date)?.batch === r.batch_id);
  for (const [day, state] of selected) {
    const slice = output.filter((r) => r.date === day);
    if (slice.length !== state.expected || new Set(slice.map((r) => r.row_key)).size !== slice.length) {
      throw new Error(`SQL analytics publication is not fully visible for ${day}/${table}; retry after synchronization`);
    }
  }
  return output;
}

export async function loadDashboard(client: AppClient, enterprise: string, since: string, until: string): Promise<DashboardData> {
  if (!/^[\w.-]+$/.test(enterprise)) throw new Error('Specify an enterprise slug');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) ||
      !Number.isFinite(Date.parse(since)) || !Number.isFinite(Date.parse(until)) ||
      since > until || Date.parse(until) - Date.parse(since) > 92 * 86400000) {
    throw new Error('Choose a valid date range of at most 93 days');
  }
  const where = { enterprise: { eq: enterprise }, date: { gte: since, lte: until } };
  const api = client.connectors.analytics;
  const publications = await readAll(api.Publication.select([...envelopeFields]).where(where)
    .orderBy({ date: 'asc' }).first(500));
  for (let day = Date.parse(since); day <= Date.parse(until); day += 86400000) {
    if (!publications.some((p) => p.date === new Date(day).toISOString().slice(0, 10))) {
      throw new Error(`No complete published data for ${new Date(day).toISOString().slice(0, 10)}; narrow the range or resolve ingestion coverage`);
    }
  }
  const queries = {
    usage_scope_day: () => readAll(api.ScopeUsage.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    usage_user_day: () => readAll(api.UserUsage.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    usage_breakdown_day: () => readAll(api.Breakdown.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    usage_repo_day: () => readAll(api.RepositoryUsage.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    team_membership_day: () => readAll(api.TeamMembership.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    billing_credit_day: () => readAll(api.Billing.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
    value_fact: () => readAll(api.ProjectValue.select([...envelopeFields]).where(where).orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)),
  } satisfies Record<AnalyticsTable, () => Promise<Envelope[]>>;
  const rows = {} as Record<AnalyticsTable, Envelope[]>;
  // Sequential bounded reads avoid a fan-out of overlapping paged requests.
  for (const table of Object.keys(queries) as AnalyticsTable[]) {
    rows[table] = selectPublished(await queries[table](), publications, table);
  }
  const wireCosts = await readAll(api.ProjectCost.select([...costFields]).where(where)
    .orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500));
  const costs: CostRow[] = selectPublished(wireCosts, publications, 'ai_cost_fact').map((r) => ({
    ...r, status: statusSchema.parse(r.status), org: r.org ?? null, repo: r.repo ?? null, model: r.model ?? null,
  }));
  const accountingPublications = await readAll(api.AccountingPublication.select([...envelopeFields]).where(where)
    .orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(100));
  const bookedWire = accountingPublications.length ? await readAll(api.BookedCost.select([...costFields]).where(where)
    .orderBy({ date: 'asc', batch_id: 'asc', row_key: 'asc' }).first(500)) : [];
  const bookedCosts: CostRow[] = bookedWire.map((r) => ({
    ...r, status: statusSchema.parse(r.status), org: r.org ?? null, repo: r.repo ?? null, model: r.model ?? null,
  }));
  for (const publication of accountingPublications) {
    const state = parsePayload(publication);
    if (typeof state.period !== 'string' || state.status !== 'complete') throw new Error('Invalid accounting publication');
    if (state.period + '-01' < since) continue;
    const slice = bookedCosts.filter((r) => r.accounting_version === publication.batch_id);
    if (slice.length !== state.row_count || new Set(slice.map((r) => r.row_key)).size !== slice.length) {
      throw new Error('Booked accounting version is not fully visible in SQL analytics; retry after synchronization');
    }
  }
  return { publications, rows, costs, bookedCosts, accountingPublications };
}

export async function getControls(client: AppClient): Promise<Controls> {
  const api = client.connectors.controls;
  const revision = async () => {
    const rows = await readAll(api.ControlRevision.select(['revision']).orderBy({ revision: 'asc' }).first(2), 2);
    if (rows.length !== 1 || !/^\d{1,18}$/.test(rows[0]!.revision)) throw new Error('Invalid control revision state');
    return rows[0]!.revision;
  };
  const before = await revision();
  const snapshot = await readAll(api.ControlSnapshot.select(['revision', 'payload']).orderBy({ revision: 'asc' }).first(2), 2);
  const after = await revision();
  return decodeControls(before, snapshot, after);
}

export function decodeControls(before: string, snapshot: { revision: string; payload: string }[], after: string): Controls {
  if (snapshot.length !== 1 || before !== after || before !== snapshot[0]!.revision) {
    throw new Error('Controls changed during the delegated read; reload before editing');
  }
  const payload = controlSnapshotSchema.parse(JSON.parse(snapshot[0]!.payload));
  for (const kind of ['mappings', 'values', 'pricing'] as const) validateControls(kind, payload[kind]);
  return { revision: before, ...payload };
}
export async function putControls(client: AppClient, kind: ControlKind, rows: ControlRow[], expectedRevision: string): Promise<void> {
  await client.functions.saveControls.invoke({
    requestJson: JSON.stringify({ kind, rows, expectedRevision, requestId: crypto.randomUUID() }),
  });
}
