import { describe, expect, it } from 'vitest';
import { EXPORT_COLUMNS, EXPORT_LABELS } from './export';
import { SYNC_OUTCOMES, syncOutcomeOf, syncReceiptListQuerySchema } from './sync-receipts';

describe('sync receipts', () => {
  it('a 409 is a conflict, any other failure a refusal', () => {
    expect(syncOutcomeOf(409)).toBe('CONFLICT');
    for (const status of [400, 401, 403, 404, 422, 500])
      expect(syncOutcomeOf(status)).toBe('REFUSED');
  });

  it('filters by device, user, outcome and an ordered period', () => {
    const parsed = syncReceiptListQuerySchema.parse({
      deviceId: '0193a4b2-0000-7000-8000-000000000001',
      outcome: 'REFUSED',
      receivedFrom: '2026-12-01',
      receivedTo: '2026-12-20',
    });
    expect(parsed).toMatchObject({ page: 1, outcome: 'REFUSED', receivedTo: '2026-12-20' });
    expect(
      syncReceiptListQuerySchema.safeParse({ receivedFrom: '2026-12-20', receivedTo: '2026-12-01' })
        .success,
    ).toBe(false);
    expect(syncReceiptListQuerySchema.safeParse({ outcome: 'LOST' }).success).toBe(false);
  });

  it('labels every column and outcome of the export in both languages', () => {
    for (const labels of Object.values(EXPORT_LABELS)) {
      for (const column of EXPORT_COLUMNS.syncReceipts) {
        expect(labels.headers.syncReceipts[column]).toBeTruthy();
      }
      for (const outcome of SYNC_OUTCOMES) expect(labels.syncOutcomes[outcome]).toBeTruthy();
    }
  });
});
