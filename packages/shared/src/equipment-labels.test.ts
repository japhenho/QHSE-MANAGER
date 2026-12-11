import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_LABEL_PATTERN,
  EQUIPMENT_LABEL_SHEET_LIMIT,
  equipmentLabelPath,
  equipmentLabelSheetQuerySchema,
  regenerateEquipmentLabelSchema,
} from './equipment-labels';

const ID_A = '0193b3a0-0000-7000-8000-000000000001';
const ID_B = '0193b3a0-0000-7000-8000-000000000002';

describe('equipment labels', () => {
  it('are 22 characters of base64url, nothing else', () => {
    expect(EQUIPMENT_LABEL_PATTERN.test('AbCdEfGhIjKlMnOpQr-_09')).toBe(true);
    expect(EQUIPMENT_LABEL_PATTERN.test('AbCdEfGhIjKlMnOpQr-_0')).toBe(false);
    expect(EQUIPMENT_LABEL_PATTERN.test('AbCdEfGhIjKlMnOpQr+/09')).toBe(false);
    expect(EQUIPMENT_LABEL_PATTERN.test(ID_A)).toBe(false);
    expect(equipmentLabelPath('AbCdEfGhIjKlMnOpQr-_09')).toBe('/e/AbCdEfGhIjKlMnOpQr-_09');
  });

  it('are regenerated with a reason only', () => {
    expect(regenerateEquipmentLabelSchema.safeParse({ version: 1, reason: '  ' }).success).toBe(
      false,
    );
    expect(
      regenerateEquipmentLabelSchema.parse({ version: 2, reason: ' Étiquette arrachée ' }),
    ).toEqual({ version: 2, reason: 'Étiquette arrachée' });
  });

  it('are printed for a bounded list of distinct equipment', () => {
    expect(equipmentLabelSheetQuerySchema.parse({ ids: `${ID_A}, ${ID_B}` })).toEqual({
      ids: [ID_A, ID_B],
      locale: 'fr',
    });
    expect(equipmentLabelSheetQuerySchema.safeParse({ ids: `${ID_A},${ID_A}` }).success).toBe(
      false,
    );
    expect(equipmentLabelSheetQuerySchema.safeParse({ ids: 'EQP-0001' }).success).toBe(false);
    expect(equipmentLabelSheetQuerySchema.safeParse({}).success).toBe(false);
    const many = Array.from(
      { length: EQUIPMENT_LABEL_SHEET_LIMIT + 1 },
      (_, index) => `0193b3a0-0000-7000-8000-${String(index).padStart(12, '0')}`,
    );
    expect(equipmentLabelSheetQuerySchema.safeParse({ ids: many.join(',') }).success).toBe(false);
    expect(equipmentLabelSheetQuerySchema.safeParse({ ids: many.slice(1).join(',') }).success).toBe(
      true,
    );
  });
});
