import { createHash, randomUUID } from 'node:crypto';
import sql from 'mssql';
import { z } from 'zod';
import {
  type ControlKind, type ControlRow, type Controls, type Mapping, type Price, type Value, type Invoice,
  mappingSchema, priceSchema, validateControls, valueSchema, invoiceSchema,
} from '@metrics/shared';

export function requireAdmin(subject: string, allowedJson: string): void {
  if (!adminAllowed(subject, allowedJson)) throw new Error('Forbidden: administrator access required');
}

export function adminAllowed(subject: string, allowedJson: string): boolean {
  const allowed = z.array(z.string().min(1)).min(1).parse(JSON.parse(allowedJson));
  return Boolean(subject) && allowed.includes(subject);
}

export const saveSchema = z.object({
  kind: z.enum(['mappings', 'values', 'pricing', 'invoices']),
  expectedRevision: z.string().regex(/^\d{1,18}$/),
  requestId: z.uuid(),
  rows: z.array(z.unknown()).max(500),
}).strict();

export interface Connection {
  server: string;
  database: string;
  token: string;
}

export async function connect(config: Connection): Promise<sql.ConnectionPool> {
  if (!config.server || !config.database || !config.token) throw new Error('Control SQL configuration is incomplete');
  return new sql.ConnectionPool({
    server: config.server, database: config.database,
    options: { encrypt: true, trustServerCertificate: false },
    authentication: { type: 'azure-active-directory-access-token', options: { token: config.token } },
    pool: { max: 2, min: 0, idleTimeoutMillis: 10000 },
    requestTimeout: 30000,
  }).connect();
}

const tables = { mappings: 'dbo.repo_project_map', values: 'dbo.value_fact', pricing: 'dbo.pricing_config', invoices: 'dbo.invoice_approval' } as const;
const selects = {
  mappings: 'id,repo,project_id,wbs,customer,CONVERT(char(10),valid_from,23) valid_from,CONVERT(char(10),valid_to,23) valid_to',
  values: 'id,project_id,period,CONVERT(varchar(40),baseline_hours) baseline_hours,CONVERT(varchar(40),actual_hours) actual_hours,CONVERT(varchar(40),rate) rate,status',
  pricing: 'id,CONVERT(char(10),valid_from,23) valid_from,CONVERT(char(10),valid_to,23) valid_to,CONVERT(varchar(40),price) price,status',
  invoices: 'id,enterprise,period,CONVERT(varchar(40),usd) usd,currency,basis,approval_reference,approval',
} as const;

async function selectRows(tx: sql.Transaction, kind: ControlKind): Promise<ControlRow[]> {
  const result = await new sql.Request(tx).query<Record<string, unknown>>(`SELECT ${selects[kind]} FROM ${tables[kind]} ORDER BY id`);
  return result.recordset.map((row) => {
    if (kind === 'mappings') return mappingSchema.parse(row);
    if (kind === 'values') return valueSchema.parse(row);
    if (kind === 'invoices') return invoiceSchema.parse(row);
    return priceSchema.parse(row);
  });
}

export async function readControls(pool: sql.ConnectionPool): Promise<Controls> {
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const revision = await new sql.Request(tx).query<{ revision: string }>(
      'SELECT CONVERT(varchar(20),revision) revision FROM dbo.control_revision WITH (HOLDLOCK) WHERE id=1',
    );
    if (!revision.recordset[0]) throw new Error('Missing control revision; apply reviewed controls schema');
    const mappings = await selectRows(tx, 'mappings') as Mapping[];
    const values = await selectRows(tx, 'values') as Value[];
    const pricing = await selectRows(tx, 'pricing') as Price[];
    const invoices = await selectRows(tx, 'invoices') as Invoice[];
    await tx.commit();
    return { revision: revision.recordset[0].revision, mappings, values, pricing, invoices };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

export function preserveBooked(before: ControlRow[], after: ControlRow[]): ControlRow[] {
  const preserved = after.map((row) => {
    if (!row.id && 'status' in row && row.status === 'booked' && 'project_id' in row) {
      const old = before.find((candidate) => 'project_id' in candidate && 'period' in candidate && candidate.status === 'booked' &&
        candidate.project_id === row.project_id && candidate.period === row.period);
      if (old) return valueSchema.parse({ ...row, id: old.id });
    }
    return row;
  });
  for (const old of before) {
    if ('status' in old && old.status === 'booked') {
      const current = preserved.find((r) => r.id === old.id);
      if (!current || JSON.stringify(valueSchema.parse(current)) !== JSON.stringify(valueSchema.parse(old))) {
        throw new Error('Booked values are immutable; use a separately reviewed accounting revision');
      }
    }
  }
  return preserved;
}

export function preserveInvoices(before: ControlRow[], after: ControlRow[]): void {
  for (const old of before) {
    const current = after.find((row) => row.id === old.id);
    if (!current || JSON.stringify(invoiceSchema.parse(current)) !== JSON.stringify(invoiceSchema.parse(old))) {
      throw new Error('Invoice approvals are immutable; append a new approved version');
    }
  }
}

async function insertRow(tx: sql.Transaction, kind: ControlKind, row: ControlRow, revision: string, subject: string): Promise<void> {
  const request = new sql.Request(tx)
    .input('id', sql.UniqueIdentifier, row.id || randomUUID())
    .input('revision', sql.BigInt, revision);
  if (kind === 'mappings') {
    const r = mappingSchema.parse(row);
    request.input('repo', sql.NVarChar(300), r.repo)
      .input('project', sql.NVarChar(120), r.project_id)
      .input('wbs', sql.NVarChar(120), r.wbs)
      .input('customer', sql.NVarChar(200), r.customer)
      .input('start', sql.VarChar(10), r.valid_from)
      .input('end', sql.VarChar(10), r.valid_to);
    await request.query(`INSERT dbo.repo_project_map
      (id,repo,project_id,wbs,customer,valid_from,valid_to,revision)
      VALUES (@id,@repo,@project,@wbs,@customer,CONVERT(date,@start,23),CONVERT(date,@end,23),@revision)`);
  } else if (kind === 'values') {
    const r = valueSchema.parse(row);
    // Decimal strings are converted in SQL, never through an IEEE Number binding.
    request.input('project', sql.NVarChar(120), r.project_id)
      .input('period', sql.Char(7), r.period)
      .input('baseline', sql.VarChar(40), r.baseline_hours)
      .input('actual', sql.VarChar(40), r.actual_hours)
      .input('rate', sql.VarChar(40), r.rate)
      .input('status', sql.NVarChar(12), r.status);
    await request.query(`INSERT dbo.value_fact
      (id,project_id,period,baseline_hours,actual_hours,rate,status,revision)
      VALUES (@id,@project,@period,CONVERT(decimal(18,6),@baseline),
      CONVERT(decimal(18,6),@actual),CONVERT(decimal(18,6),@rate),@status,@revision)`);
  } else if (kind === 'invoices') {
    const r = invoiceSchema.parse(row);
    request.input('enterprise', sql.NVarChar(200), r.enterprise)
      .input('period', sql.Char(7), r.period).input('usd', sql.VarChar(40), r.usd)
      .input('reference', sql.NVarChar(200), r.approval_reference)
      .input('actor', sql.NVarChar(200), subject);
    await request.query(`INSERT dbo.invoice_approval
      (id,enterprise,period,usd,currency,basis,approval_reference,approval,approved_by,revision)
      VALUES (@id,@enterprise,@period,CONVERT(decimal(18,2),@usd),'USD','copilot-ai-credit-only',
      @reference,'FINANCE_APPROVED',@actor,@revision)`);
  } else {
    const r = priceSchema.parse(row);
    request.input('start', sql.VarChar(10), r.valid_from)
      .input('end', sql.VarChar(10), r.valid_to)
      .input('price', sql.VarChar(40), r.price);
    await request.query(`INSERT dbo.pricing_config (id,valid_from,valid_to,price,status,revision)
      VALUES (@id,CONVERT(date,@start,23),CONVERT(date,@end,23),CONVERT(decimal(18,6),@price),'measured',@revision)`);
  }
}

export async function saveControls(pool: sql.ConnectionPool, subject: string, input: unknown): Promise<{ revision: string }> {
  const parsed = saveSchema.parse(input);
  let rows = validateControls(parsed.kind, parsed.rows);
  const hash = createHash('sha256').update(JSON.stringify({ kind: parsed.kind, rows })).digest('hex');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const revisionResult = await new sql.Request(tx).query<{ revision: string }>(
      'SELECT CONVERT(varchar(20),revision) revision FROM dbo.control_revision WITH (UPDLOCK,HOLDLOCK) WHERE id=1',
    );
    const prior = await new sql.Request(tx).input('request', sql.UniqueIdentifier, parsed.requestId)
      .query<{ body_hash: string; actor: string; revision: string }>(
        'SELECT body_hash,actor,CONVERT(varchar(20),revision) revision FROM dbo.control_audit WHERE request_id=@request',
      );
    if (prior.recordset[0]) {
      if (prior.recordset[0].body_hash !== hash || prior.recordset[0].actor !== subject) {
        throw new Error('Idempotency request conflicts with an existing transaction');
      }
      await tx.commit();
      return { revision: prior.recordset[0].revision };
    }
    const oldRevision = revisionResult.recordset[0]?.revision;
    if (oldRevision !== parsed.expectedRevision) throw new Error('Control revision conflict; reload before saving');
    const before = await selectRows(tx, parsed.kind);
    if (parsed.kind === 'invoices') preserveInvoices(before, rows);
    else rows = preserveBooked(before, rows);
    const revision = (BigInt(oldRevision) + 1n).toString();
    if (parsed.kind !== 'invoices') await new sql.Request(tx).query(`DELETE FROM ${tables[parsed.kind]}`);
    for (const row of rows) {
      if (parsed.kind !== 'invoices' || !before.some((old) => old.id === row.id)) {
        await insertRow(tx, parsed.kind, row, revision, subject);
      }
    }
    const after = await selectRows(tx, parsed.kind);
    await new sql.Request(tx).input('revision', sql.BigInt, revision)
      .query('UPDATE dbo.control_revision SET revision=@revision WHERE id=1');
    await new sql.Request(tx)
      .input('request', sql.UniqueIdentifier, parsed.requestId)
      .input('revision', sql.BigInt, revision)
      .input('kind', sql.NVarChar(12), parsed.kind)
      .input('hash', sql.Char(64), hash)
      .input('actor', sql.NVarChar(200), subject)
      .input('count', sql.Int, after.length)
      .input('before', sql.NVarChar(sql.MAX), JSON.stringify(before))
      .input('after', sql.NVarChar(sql.MAX), JSON.stringify(after))
      .query(`INSERT dbo.control_audit
        (request_id,revision,kind,body_hash,actor,row_count,before_json,after_json)
        VALUES (@request,@revision,@kind,@hash,@actor,@count,@before,@after)`);
    await tx.commit();
    return { revision };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}
