import { describe, expect, it } from 'vitest';
import { attribution, bookedVersions, exactSum, scopeSummary } from './dashboard.js';
import { demoData, demoMonthlyData, demoInvoiceVersion } from './demo.js';

describe('honest dashboard arithmetic', () => {
  it('distinguishes missing from measured zero and preserves money precision', () => {
    expect(exactSum([undefined, null])).toBeNull();
    expect(exactSum(['12', undefined])).toBeNull();
    expect(exactSum(['0'])).toBe('0');
    expect(exactSum(['9007199254740993', '0.000000001'])).toBe('9007199254740993.000000001');
  });
  it('does not sum active-user snapshots or invent attribution', () => {
    const summary = scopeSummary(demoData);
    expect(summary['Latest daily active users']).toBe('2');
    const result = attribution(demoData, '2026-01-01', '2026-01-02');
    expect(result.coverage).toBe('0.00');
    expect(result.unassigned).toBe(result.credits);
    expect(result.projects.every((r) => r['Net value USD'] === 'Unavailable')).toBe(true);
  });
  it('selects one compatible accounting version instead of adding booked and measured cost', () => {
    expect(attribution(demoMonthlyData, '2026-01-01', '2026-01-31').usd).toBe('31');
    const booked = attribution(demoMonthlyData, '2026-01-01', '2026-01-31', 'booked', 'estimated', demoInvoiceVersion);
    expect(booked.usd).toBe('46.5');
    expect(booked.credits).toBe('3100');
    expect(booked.coverage).toBe('0.00');
    expect(attribution(demoMonthlyData, '2026-01-01', '2026-01-02', 'booked', 'estimated', demoInvoiceVersion).available).toBe(false);
    expect(attribution(demoMonthlyData, '2026-01-01', '2026-01-31', 'estimated').usd).toBe('Unavailable');
    expect(bookedVersions(demoMonthlyData, '2026-01-01', '2026-01-31')).toHaveLength(1);
    const malformed = { ...demoMonthlyData, accountingPublications: demoMonthlyData.accountingPublications.map((r) => ({ ...r, date: '2026-01-30' })) };
    expect(bookedVersions(malformed, '2026-01-01', '2026-01-30')).toHaveLength(0);
  });
  it('uses only the selected value scenario and exact matching monthly period', () => {
    const fixture = structuredClone(demoMonthlyData);
    fixture.costs = fixture.costs.map((r) => ({ ...r, project_id: 'P1' }));
    fixture.rows.value_fact = [{ date: '2026-01-31', enterprise: 'synthetic-enterprise', batch_id: 'value', row_key: 'v1',
      payload: JSON.stringify({ project_id: 'P1', period: '2026-01', baseline_hours: '10', actual_hours: '4', rate: '100', status: 'estimated' }) }];
    expect(attribution(fixture, '2026-01-01', '2026-01-31').projects[0]?.['Net value USD']).toBe('569');
    expect(attribution(fixture, '2026-01-01', '2026-01-31', 'measured', 'booked').projects[0]?.['Net value USD']).toBe('Unavailable');
    expect(attribution(fixture, '2026-01-01', '2026-01-02').projects[0]?.['Net value USD']).toBe('Unavailable');
  });
});
