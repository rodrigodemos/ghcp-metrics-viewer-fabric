import { describe, expect, it } from 'vitest';
import { decodeControls, readAll, selectPublished } from './service.js';
import type { Envelope } from '@metrics/shared';

const publication: Envelope = { date: '2026-01-01', enterprise: 'synthetic', batch_id: 'b2', row_key: 'p',
  payload: JSON.stringify({ billing_complete: true, table_counts: { example: 1 } }) };
describe('published analytics boundary', () => {
  it('rejects concurrent or malformed delegated control snapshots', () => {
    const snapshot = [{ revision: '3', payload: '{"mappings":[],"values":[],"pricing":[],"invoices":[]}' }];
    expect(decodeControls('3', snapshot, '3').revision).toBe('3');
    expect(() => decodeControls('2', snapshot, '3')).toThrow('changed');
    expect(() => decodeControls('3', snapshot, '4')).toThrow('changed');
    expect(() => decodeControls('3', [{ revision: '3', payload: '{"mappings":[{}],"values":[],"pricing":[]}' }], '3')).toThrow();
  });
  it('selects only the complete chosen batch and rejects lag/duplicates', () => {
    const row = { ...publication, row_key: 'r' };
    expect(selectPublished([{ ...row, batch_id: 'b1' }, row], [publication], 'example')).toEqual([row]);
    expect(() => selectPublished([], [publication], 'example')).toThrow('not fully visible');
    expect(() => selectPublished([row, row], [publication], 'example')).toThrow();
    expect(() => selectPublished([row], [publication, publication], 'example')).toThrow('Multiple');
  });
  it('reads every page and rejects repeated cursors rather than truncating', async () => {
    const last = { executePaginated: async () => ({ items: [2], hasNextPage: false }), after: () => last };
    const first = { executePaginated: async () => ({ items: [1], hasNextPage: true, endCursor: 'next' }), after: () => last };
    expect(await readAll(first)).toEqual([1, 2]);
    const loop = { executePaginated: async () => ({ items: [1], hasNextPage: true, endCursor: 'same' }), after: () => loop };
    await expect(readAll(loop)).rejects.toThrow('cursor');
  });
});
