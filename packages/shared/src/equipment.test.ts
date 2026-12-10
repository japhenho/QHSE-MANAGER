import { describe, expect, it } from 'vitest';
import {
  createEquipmentCategorySchema,
  createEquipmentSchema,
  equipmentListQuerySchema,
  equipmentTransitionSchema,
  updateEquipmentCategorySchema,
  updateEquipmentSchema,
} from './equipment';

const ID = '0190a0b0-0000-7000-8000-000000000001';

describe('equipment categories', () => {
  it('normalizes the code and requires the instrument flag', () => {
    const category = createEquipmentCategorySchema.parse({
      code: 'gas_detector',
      labels: { fr: 'DÉMO Détecteur de gaz', en: 'DEMO Gas detector' },
      measuringInstrument: true,
    });
    expect(category.code).toBe('GAS_DETECTOR');
    expect(
      createEquipmentCategorySchema.safeParse({ code: 'PUMP', labels: { fr: 'x' } }).success,
    ).toBe(false);
  });

  it('changes only the labels: neither the code nor the instrument flag', () => {
    expect(updateEquipmentCategorySchema.safeParse({ version: 1 }).success).toBe(false);
    expect(
      updateEquipmentCategorySchema.safeParse({
        version: 1,
        labels: { fr: 'x' },
        measuringInstrument: false,
      }).success,
    ).toBe(false);
  });
});

describe('equipment', () => {
  it('requires a site, a category, a name and a criticality', () => {
    const equipment = createEquipmentSchema.parse({
      siteId: ID,
      categoryId: ID,
      name: '  DÉMO Pompe incendie  ',
      criticality: 'CRITICAL',
    });
    expect(equipment.name).toBe('DÉMO Pompe incendie');
    expect(createEquipmentSchema.safeParse({ siteId: ID, categoryId: ID, name: 'x' }).success).toBe(
      false,
    );
  });

  it('refuses an update that changes nothing, and accepts clearing an optional text', () => {
    expect(updateEquipmentSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateEquipmentSchema.parse({ version: 1, serialNumber: null }).serialNumber).toBe(null);
  });

  it('never changes the status through an update or an unknown action', () => {
    expect(updateEquipmentSchema.safeParse({ version: 1, status: 'IN_SERVICE' }).success).toBe(
      false,
    );
    expect(equipmentTransitionSchema.safeParse({ action: 'archive', version: 1 }).success).toBe(
      false,
    );
  });

  it('lists by number by default', () => {
    expect(equipmentListQuerySchema.parse({})).toMatchObject({ sort: 'number', order: 'asc' });
  });
});
