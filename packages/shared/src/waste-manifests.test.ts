import { describe, expect, it } from 'vitest';
import {
  recordWasteReceiptSchema,
  setWasteManifestLotsSchema,
  type WasteManifestBlockerInput,
  wasteManifestBlockers,
  wasteQuantitiesDiffer,
} from './waste-manifests';

const base: WasteManifestBlockerInput = {
  status: 'DRAFT',
  lotCount: 2,
  collectorCleared: true,
  removedQuantity: null,
  receivedOn: null,
  receivedQuantity: null,
  actualRouteCode: null,
  discrepancyReason: null,
  receiptFileCount: 0,
};

describe('waste manifests', () => {
  it('blocks the removal of a draft without lots or with a collector not cleared', () => {
    expect(wasteManifestBlockers(base)).toEqual([]);
    expect(wasteManifestBlockers({ ...base, lotCount: 0, collectorCleared: false })).toEqual([
      'no_lots',
      'collector_not_cleared',
    ]);
  });

  it('asks for the receipt, then a reason for a gap compared exactly', () => {
    const removed = { ...base, status: 'REMOVED' as const, removedQuantity: '12.5' };
    expect(wasteManifestBlockers(removed)).toEqual(['receipt_missing']);
    const received = {
      ...removed,
      receivedOn: '2026-12-01',
      receivedQuantity: '12.500',
      actualRouteCode: 'ROUTE_A',
    };
    expect(wasteManifestBlockers(received)).toEqual([]);
    expect(wasteManifestBlockers({ ...received, receivedQuantity: '12.4' })).toEqual([
      'discrepancy_reason_required',
    ]);
    expect(
      wasteManifestBlockers({
        ...received,
        receivedQuantity: '12.4',
        discrepancyReason: 'Drained',
      }),
    ).toEqual([]);
    expect(wasteQuantitiesDiffer('1.000', '1')).toBe(false);
  });

  it('closes a received manifest only with a receipt file', () => {
    const received = { ...base, status: 'RECEIVED' as const };
    expect(wasteManifestBlockers(received)).toEqual(['receipt_file_required']);
    expect(wasteManifestBlockers({ ...received, receiptFileCount: 1 })).toEqual([]);
    expect(wasteManifestBlockers({ ...base, status: 'CLOSED' })).toEqual([]);
  });

  it('refuses duplicate lots and a receipt without a positive quantity', () => {
    const id = '0190a0a0-0000-7000-8000-000000000001';
    expect(setWasteManifestLotsSchema.safeParse({ version: 1, lotIds: [id, id] }).success).toBe(
      false,
    );
    expect(
      recordWasteReceiptSchema.safeParse({
        version: 1,
        receivedOn: '2026-12-01',
        receivedQuantity: '0',
        actualRouteCode: 'ROUTE_A',
      }).success,
    ).toBe(false);
  });
});
