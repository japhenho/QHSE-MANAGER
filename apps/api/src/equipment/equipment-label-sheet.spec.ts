import { describe, expect, it } from '@jest/globals';
import { pdfText } from '../../test/support/pdf-text.js';
import { LABELS_PER_PAGE, renderEquipmentLabelSheet } from './equipment-label-sheet.js';

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    url: `https://qhse.example.test/e/AdKPuCZdRdq0pQlapflzP${String(index % 10)}`,
    number: `EQP-${String(index + 1).padStart(4, '0')}`,
    name: `DÉMO Extincteur ${String(index + 1)}`,
    site: 'DÉMO Terminal Nord',
  }));

describe('sheet of equipment labels', () => {
  it('lays out the labels in the order given, page after page', async () => {
    const count = LABELS_PER_PAGE + 1;
    const pdf = await pdfText(
      await renderEquipmentLabelSheet({
        title: 'Étiquettes d’équipements',
        demo: null,
        scan: 'Scanner, puis se connecter',
        items: items(count),
        createdAt: new Date('2026-12-12T09:00:00Z'),
      }),
    );
    expect(pdf.pages).toHaveLength(2);
    expect(pdf.info['Title']).toBe('Étiquettes d’équipements');
    expect(pdf.pages[0]).toContain('EQP-0001');
    expect(pdf.pages[0]).toContain(`EQP-${String(LABELS_PER_PAGE).padStart(4, '0')}`);
    expect(pdf.pages[1]).toContain(`EQP-${String(count).padStart(4, '0')}`);
    expect(pdf.text).toContain('DÉMO Terminal Nord');
    // The address of the QR code is drawn, never written.
    expect(pdf.text).not.toContain('qhse.example.test');
    expect(pdf.text).not.toContain('DEMO');
  });

  it('marks every label of a demonstration tenant', async () => {
    const pdf = await pdfText(
      await renderEquipmentLabelSheet({
        title: 'Equipment labels',
        demo: 'DEMO',
        scan: 'Scan, then sign in',
        items: items(3),
        createdAt: new Date('2026-12-12T09:00:00Z'),
      }),
    );
    expect(pdf.text.match(/DEMO\b/g)).toHaveLength(3);
    expect(pdf.text.match(/Scan, then sign in/g)).toHaveLength(3);
  });
});
