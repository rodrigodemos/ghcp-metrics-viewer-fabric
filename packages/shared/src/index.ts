import { Decimal } from 'decimal.js';
import Papa from 'papaparse';
import { z } from 'zod';

Decimal.set({ precision: 140, rounding: Decimal.ROUND_HALF_EVEN });
export { Decimal };

export const statusSchema = z.enum(['measured', 'estimated', 'booked']);
export type Status = z.infer<typeof statusSchema>;
export type ControlKind = 'mappings' | 'values' | 'pricing' | 'invoices';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s,
  'Expected a real UTC calendar date',
);
const bounded = (max: number) => z.string().trim().min(1).max(max);
const money = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/, 'Expected a nonnegative decimal with at most 6 fractional digits')
  .transform((value) => new Decimal(value).toFixed());
const id = z.uuid().optional();
const endDate = z.union([date, z.literal(''), z.null()]).transform((s) => s || null);
const project = bounded(120).refine((s) => s !== 'UNASSIGNED', 'UNASSIGNED is reserved');

export const mappingSchema = z.object({
  id,
  repo: bounded(300).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'Use owner/repository').transform((s) => s.toLowerCase()),
  project_id: project,
  wbs: bounded(120),
  customer: bounded(200),
  valid_from: date,
  valid_to: endDate,
}).strict().refine((r) => !r.valid_to || r.valid_from < r.valid_to, 'valid_to must be after valid_from');

export const valueSchema = z.object({
  id,
  project_id: project,
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  baseline_hours: money,
  actual_hours: money,
  rate: money,
  status: statusSchema,
}).strict();

export const priceSchema = z.object({
  id,
  valid_from: date,
  valid_to: endDate,
  price: money,
  status: z.literal('measured'),
}).strict().refine((r) => !r.valid_to || r.valid_from < r.valid_to, 'valid_to must be after valid_from');

export const invoiceSchema = z.object({
  id,
  enterprise: bounded(200).regex(/^[A-Za-z0-9_.-]+$/),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  usd: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).transform((s) => new Decimal(s).toFixed(2)),
  currency: z.literal('USD'),
  basis: z.literal('copilot-ai-credit-only'),
  approval_reference: bounded(200),
  approval: z.literal('FINANCE_APPROVED'),
}).strict();

export type Mapping = z.infer<typeof mappingSchema>;
export type Value = z.infer<typeof valueSchema>;
export type Price = z.infer<typeof priceSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;
export type ControlRow = Mapping | Value | Price | Invoice;
export interface Controls {
  revision: string;
  mappings: Mapping[];
  values: Value[];
  pricing: Price[];
  invoices: Invoice[];
}
export const controlSnapshotSchema = z.object({
  mappings: z.array(mappingSchema), values: z.array(valueSchema), pricing: z.array(priceSchema), invoices: z.array(invoiceSchema),
}).strict();
export const controlSchemas = { mappings: mappingSchema, values: valueSchema, pricing: priceSchema, invoices: invoiceSchema };
export const csvColumns: Record<ControlKind, string[]> = {
  mappings: ['repo', 'project_id', 'wbs', 'customer', 'valid_from', 'valid_to'],
  values: ['project_id', 'period', 'baseline_hours', 'actual_hours', 'rate', 'status'],
  pricing: ['valid_from', 'valid_to', 'price', 'status'],
  invoices: ['enterprise', 'period', 'usd', 'currency', 'basis', 'approval_reference', 'approval'],
};

export function validateControls(kind: ControlKind, input: unknown): ControlRow[] {
  const rows = z.array(controlSchemas[kind]).max(500).parse(input);
  const ids = rows.flatMap((r) => r.id ? [r.id] : []);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate row id');
  if (kind === 'invoices') {
    const keys = rows.map((r) => {
      const invoice = invoiceSchema.parse(r);
      return `${invoice.enterprise}\0${invoice.period}\0${invoice.approval_reference}`;
    });
    if (new Set(keys).size !== keys.length) throw new Error('Duplicate invoice approval reference for enterprise/month');
  } else if (kind === 'values') {
    const keys = rows.map((r) => {
      const v = valueSchema.parse(r);
      return `${v.project_id}\0${v.period}\0${v.status}`;
    });
    if (new Set(keys).size !== keys.length) throw new Error('Duplicate project/month/status');
  } else {
    const intervals = rows.map((r) => kind === 'mappings' ? mappingSchema.parse(r) : priceSchema.parse(r));
    const sorted = [...intervals].sort((a, b) => {
      const ak = 'repo' in a ? a.repo : '';
      const bk = 'repo' in b ? b.repo : '';
      return ak.localeCompare(bk) || a.valid_from.localeCompare(b.valid_from);
    });
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1]!, b = sorted[i]!;
      if (('repo' in a ? a.repo : '') === ('repo' in b ? b.repo : '') &&
          (!a.valid_to || b.valid_from < a.valid_to)) {
        throw new Error(`Overlapping effective intervals at ${b.valid_from}`);
      }
    }
  }
  return rows;
}

export function parseControlCsv(kind: ControlKind, csv: string): ControlRow[] {
  if (new TextEncoder().encode(csv).length > 512_000) throw new Error('CSV exceeds 512 KB limit');
  const result = Papa.parse<string[]>(csv, { skipEmptyLines: 'greedy' });
  if (result.errors.length) throw new Error(`CSV error: ${result.errors[0]!.message}`);
  const [header, ...data] = result.data;
  const expected = csvColumns[kind];
  if (!header || header.length !== expected.length || header.some((v, i) => v.trim() !== expected[i])) {
    throw new Error(`Expected CSV header: ${expected.join(',')}`);
  }
  const rows = data.map((cells, i) => {
    if (cells.length !== expected.length) throw new Error(`CSV row ${i + 2}: wrong column count`);
    const record = Object.fromEntries(expected.map((key, j) => [key, cells[j]!.trim()]));
    const parsed = controlSchemas[kind].safeParse(record);
    if (!parsed.success) throw new Error(`CSV row ${i + 2}: ${parsed.error.message}`);
    return parsed.data;
  });
  return validateControls(kind, rows);
}

export function csvExport(columns: string[], rows: Record<string, unknown>[]): string {
  return Papa.unparse({
    fields: columns,
    data: rows.map((r) => columns.map((c) => {
      const value = r[c] == null ? '' : String(r[c]);
      return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    })),
  });
}

export function valueAmount(value: Pick<Value, 'baseline_hours' | 'actual_hours' | 'rate'>): string {
  return new Decimal(value.baseline_hours).minus(value.actual_hours).times(value.rate).toFixed();
}

export interface Envelope {
  date: string;
  enterprise: string;
  batch_id: string;
  row_key: string;
  payload: string;
}
export interface CostRow {
  date: string;
  enterprise: string;
  batch_id: string;
  row_key: string;
  user: string;
  org: string | null;
  repo: string | null;
  project_id: string;
  model: string | null;
  credits: string;
  usd: string;
  source: string;
  status: Status;
  reason: string;
  accounting_version: string;
  period: string;
  price: string;
  lineage: string;
}
export type AnalyticsTable = 'usage_scope_day' | 'usage_user_day' | 'usage_breakdown_day' |
  'usage_repo_day' | 'team_membership_day' | 'billing_credit_day' | 'value_fact';
export interface DashboardData {
  publications: Envelope[];
  rows: Record<AnalyticsTable, Envelope[]>;
  costs: CostRow[];
  bookedCosts: CostRow[];
  accountingPublications: Envelope[];
}
export function parsePayload(row: Envelope): Record<string, unknown> {
  const value: unknown = JSON.parse(row.payload);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid curated payload for ${row.row_key}`);
  return value as Record<string, unknown>;
}
