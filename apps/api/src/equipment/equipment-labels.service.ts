import { Inject, Injectable } from '@nestjs/common';
import {
  type EquipmentLabelSheetQuery,
  type EquipmentLabelTarget,
  equipmentLabelPath,
  ERROR_CODES,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ENV, type Env } from '../config/index.js';
import { pdfAuthorship } from '../pdf/pdf.js';
import { PDF_LABELS } from '../pdf/pdf-labels.js';
import { TenantDatabase } from '../tenancy/index.js';
import { renderEquipmentLabelSheet } from './equipment-label-sheet.js';
import { visibleTo } from './equipment.service.js';

const RESOURCE = 'equipment';

/**
 * Labels of equipment (lot P4-04, decision D-19 provisional: option A). A label is read
 * by a signed-in caller only: it gives the equipment if the caller may read it, and
 * otherwise (another site, another tenant, a regenerated label) the answer of an unknown
 * label. The sheet prints the labels of equipment the caller reads, every one of them
 * or none (404), and each print is recorded in the history of its equipment.
 */
@Injectable()
export class EquipmentLabelsService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  resolve(actor: Actor, label: string): Promise<EquipmentLabelTarget> {
    return this.db.run(async (tx) => {
      const row = await tx.equipment.findFirst({
        where: { AND: [{ label }, visibleTo(actor)] },
        select: { id: true },
      });
      if (!row) throw new AppException(ERROR_CODES.NOT_FOUND, 'Equipment label not found');
      return { equipmentId: row.id };
    });
  }

  async sheet(
    actor: Actor,
    query: EquipmentLabelSheetQuery,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const rows = await tx.equipment.findMany({
        where: { AND: [{ id: { in: query.ids } }, visibleTo(actor)] },
        select: {
          id: true,
          number: true,
          name: true,
          label: true,
          site: { select: { name: true } },
        },
        orderBy: [{ number: 'asc' }, { id: 'asc' }],
      });
      if (rows.length !== query.ids.length) {
        throw new AppException(ERROR_CODES.NOT_FOUND, 'Equipment not found');
      }
      const authorship = await pdfAuthorship(tx, actor);
      for (const row of rows) {
        await this.audit.record(tx, {
          action: 'equipment.label_printed',
          resource: { type: RESOURCE, id: row.id },
          metadata: { number: row.number, locale: query.locale },
        });
      }
      return { rows, authorship, now: this.clock.now() };
    });
    const labels = PDF_LABELS[query.locale];
    const content = await renderEquipmentLabelSheet({
      title: labels.titles.equipmentLabels,
      demo: read.authorship.demo ? labels.equipmentLabels.demo : null,
      scan: labels.equipmentLabels.scan,
      items: read.rows.map((row) => ({
        url: `${this.env.WEB_APP_URL}${equipmentLabelPath(row.label)}`,
        number: row.number,
        name: row.name,
        site: row.site.name,
      })),
      createdAt: read.now,
    });
    const first = read.rows[0]?.number ?? '';
    const last = read.rows.at(-1)?.number ?? '';
    return { number: first === last ? first : `${first}-${last}`, content };
  }
}
