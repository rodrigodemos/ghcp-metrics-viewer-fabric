import { describe, expect, it } from 'vitest';
import { preserveBooked, preserveInvoices, requireAdmin, saveSchema } from './controls.js';
import { invoiceSchema, parseControlCsv } from '@metrics/shared';

describe('privileged controls', () => {
  it('requires an exact injected subject, not a caller role', () => {
    expect(() => requireAdmin('user', '["admin"]')).toThrow('Forbidden');
    expect(() => requireAdmin('', '["admin"]')).toThrow();
    expect(() => requireAdmin('admin', '[]')).toThrow();
    expect(() => requireAdmin('admin', '["admin"]')).not.toThrow();
    expect(() => saveSchema.parse({ kind: 'values', role: 'admin' })).toThrow();
  });
  it('preserves booked values and rejects deletion or modification', () => {
    const row = { id: '550e8400-e29b-41d4-a716-446655440000', project_id: 'P1', period: '2026-01', baseline_hours: '4', actual_hours: '2', rate: '100', status: 'booked' as const };
    expect(() => preserveBooked([row], [{ ...row }])).not.toThrow();
    expect(() => preserveBooked([row], [])).toThrow('immutable');
    expect(() => preserveBooked([row], [{ ...row, rate: '200' }])).toThrow('immutable');
    const csv = 'project_id,period,baseline_hours,actual_hours,rate,status\nP1,2026-01,4.000000,2,100,booked';
    const imported = preserveBooked([row], parseControlCsv('values', csv));
    expect(imported[0]?.id).toBe(row.id);
    expect(() => preserveBooked([row], parseControlCsv('values', csv.replace(',100,booked', ',200,booked')))).toThrow('immutable');
    const second = { ...row, id: '550e8400-e29b-41d4-a716-446655440001', project_id: 'P2' };
    expect(() => preserveBooked([row, second], [row])).toThrow('immutable');
    expect(preserveBooked([], [])).toEqual([]);
  });
  it('requires explicit comparable finance approval and preserves immutable invoice versions', () => {
    const invoice = invoiceSchema.parse({ id: '550e8400-e29b-41d4-a716-446655440000',
      enterprise: 'synthetic', period: '2026-01', usd: '12.30', currency: 'USD',
      basis: 'copilot-ai-credit-only', approval_reference: 'synthetic-finance-1', approval: 'FINANCE_APPROVED' });
    expect(() => invoiceSchema.parse({ ...invoice, currency: 'EUR' })).toThrow();
    expect(() => invoiceSchema.parse({ ...invoice, approval: 'yes' })).toThrow();
    const csv = 'enterprise,period,usd,currency,basis,approval_reference,approval\nsynthetic,2026-01,12.30,USD,copilot-ai-credit-only,synthetic-finance-2,FINANCE_APPROVED';
    expect(parseControlCsv('invoices', csv)[0]).toMatchObject({ usd: '12.30', approval_reference: 'synthetic-finance-2' });
    expect(() => parseControlCsv('invoices', csv.replace(',USD,', ',EUR,'))).toThrow();
    expect(() => preserveInvoices([invoice], [])).toThrow('immutable');
    expect(() => preserveInvoices([invoice], [{ ...invoice, usd: '12.31' }])).toThrow('immutable');
    expect(() => preserveInvoices([invoice], [invoice, { ...invoice, id: undefined, approval_reference: 'new-version' }])).not.toThrow();
  });
});
