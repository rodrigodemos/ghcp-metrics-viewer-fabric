import { describe, expect, it } from 'vitest';
import { csvExport, parseControlCsv, validateControls, valueAmount } from './index.js';

const row = { repo: 'Demo/App', project_id: 'P1', wbs: 'W1', customer: 'Synthetic', valid_from: '2026-01-01', valid_to: '2026-02-01' };
describe('control validation', () => {
  it('accepts adjoining intervals and normalizes repo names', () => {
    expect(validateControls('mappings', [row, { ...row, valid_from: '2026-02-01', valid_to: null }])[0]).toMatchObject({ repo: 'demo/app' });
  });
  it('rejects overlaps, invalid dates and duplicate months', () => {
    expect(() => validateControls('mappings', [row, { ...row, valid_to: null }])).toThrow('Overlapping');
    expect(() => validateControls('mappings', [{ ...row, valid_from: '2026-02-30' }])).toThrow();
    const v = { project_id: 'P1', period: '2026-01', baseline_hours: '4', actual_hours: '8', rate: '100', status: 'estimated' };
    expect(() => validateControls('values', [v, v])).toThrow('Duplicate');
    expect(valueAmount(v)).toBe('-400');
  });
  it('parses quoted CSV, reports row errors and never rounds decimals', () => {
    expect(parseControlCsv('mappings', 'repo,project_id,wbs,customer,valid_from,valid_to\r\ndemo/app,P1,W1,"Customer, One",2026-01-01,')[0]).toMatchObject({ customer: 'Customer, One' });
    expect(() => parseControlCsv('values', 'project_id,period,baseline_hours,actual_hours,rate,status\nP1,2026-01,1.0000001,0,1,estimated')).toThrow('CSV row 2');
  });
  it('neutralizes spreadsheet formulas on export', () => {
    expect(csvExport(['repo'], [{ repo: '=HYPERLINK("https://invalid")' }])).toContain("'=HYPERLINK");
  });
});
