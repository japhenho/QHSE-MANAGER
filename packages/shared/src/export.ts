import { z } from 'zod';
import { CAPA_PRIORITIES, CAPA_STATUSES, CAPA_TYPES } from './capa';
import { INCIDENT_STATUSES } from './incidents';
import { INSPECTION_STATUSES } from './inspection';
import { type Locale, SUPPORTED_LOCALES } from './locales';
import { RISK_STATUSES } from './risk';
import { SYNC_OUTCOMES } from './sync-receipts';

/**
 * Exports of the lists (lot P2-15). An export is the list the caller would read with the
 * same filters, every page at once, as a CSV or XLSX file: same rows (the caller's scope),
 * same order. Above `EXPORT_MAX_ROWS` rows the server refuses (`422`
 * `export_too_large`) rather than cutting the file short. Column headers and enumerated
 * values are written in the caller's language; instants carry their time zone.
 */
export const EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Rows an export may hold at most; narrow the filters beyond. */
export const EXPORT_MAX_ROWS = 5000;

export const EXPORT_MEDIA_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * Parameters of an export, next to the filters of its list (`GET /<list>/export?…`).
 * The list's paging parameters, if sent, are ignored: an export holds every page.
 */
export const exportParamsSchema = z.object({
  format: z.enum(EXPORT_FORMATS),
  locale: z.enum(SUPPORTED_LOCALES).default('fr'),
});
export type ExportParams = z.infer<typeof exportParamsSchema>;

/** Stable reasons in `details.reason` of the errors of the export routes. */
export const EXPORT_ERROR_REASONS = ['export_too_large'] as const;
export type ExportErrorReason = (typeof EXPORT_ERROR_REASONS)[number];

/** The lists that can be exported, and their columns in file order. */
export const EXPORT_COLUMNS = {
  incidents: [
    'number',
    'status',
    'company',
    'site',
    'occurredAt',
    'eventType',
    'severity',
    'title',
    'location',
    'reportedBy',
    'submittedAt',
  ],
  capa: [
    'number',
    'status',
    'type',
    'priority',
    'title',
    'site',
    'owner',
    'dueDate',
    'overdue',
    'source',
    'createdAt',
  ],
  risks: [
    'number',
    'status',
    'site',
    'activity',
    'hazard',
    'initialLevel',
    'residualLevel',
    'assessedAt',
  ],
  inspections: [
    'number',
    'status',
    'site',
    'template',
    'inspector',
    'plannedDate',
    'overdue',
    'findings',
  ],
  syncReceipts: [
    'receivedAt',
    'clientRecordedAt',
    'user',
    'device',
    'method',
    'route',
    'eventKey',
    'outcome',
    'httpStatus',
    'errorCode',
    'errorReason',
  ],
} as const;
export type ExportList = keyof typeof EXPORT_COLUMNS;
export type ExportColumn<L extends ExportList> = (typeof EXPORT_COLUMNS)[L][number];

export interface ExportLabels {
  /** File name, without date nor extension. */
  files: Record<ExportList, string>;
  headers: { [L in ExportList]: Record<ExportColumn<L>, string> };
  incidentStatuses: Record<(typeof INCIDENT_STATUSES)[number], string>;
  capaStatuses: Record<(typeof CAPA_STATUSES)[number], string>;
  capaTypes: Record<(typeof CAPA_TYPES)[number], string>;
  capaPriorities: Record<(typeof CAPA_PRIORITIES)[number], string>;
  riskStatuses: Record<(typeof RISK_STATUSES)[number], string>;
  inspectionStatuses: Record<(typeof INSPECTION_STATUSES)[number], string>;
  syncOutcomes: Record<(typeof SYNC_OUTCOMES)[number], string>;
  yes: string;
  no: string;
}

/** What an export writes in each language (the same words as the screens). */
export const EXPORT_LABELS: Record<Locale, ExportLabels> = {
  fr: {
    files: {
      incidents: 'incidents',
      capa: 'actions',
      risks: 'risques',
      inspections: 'inspections',
      syncReceipts: 'journal-synchronisation',
    },
    headers: {
      incidents: {
        number: 'Numéro',
        status: 'Statut',
        company: 'Entreprise',
        site: 'Site',
        occurredAt: 'Survenu le',
        eventType: 'Type d’événement',
        severity: 'Gravité',
        title: 'Titre',
        location: 'Lieu précis',
        reportedBy: 'Déclaré par',
        submittedAt: 'Soumis le',
      },
      capa: {
        number: 'Numéro',
        status: 'Statut',
        type: 'Type',
        priority: 'Priorité',
        title: 'Titre',
        site: 'Site',
        owner: 'Responsable',
        dueDate: 'Échéance',
        overdue: 'En retard',
        source: 'Origine',
        createdAt: 'Créée le',
      },
      risks: {
        number: 'Numéro',
        status: 'Statut',
        site: 'Site',
        activity: 'Activité',
        hazard: 'Danger',
        initialLevel: 'Niveau initial',
        residualLevel: 'Niveau résiduel',
        assessedAt: 'Évalué le',
      },
      inspections: {
        number: 'Numéro',
        status: 'Statut',
        site: 'Site',
        template: 'Modèle',
        inspector: 'Inspecteur',
        plannedDate: 'Date prévue',
        overdue: 'En retard',
        findings: 'Constats',
      },
      syncReceipts: {
        receivedAt: 'Reçu le (UTC)',
        clientRecordedAt: 'Saisi sur l’appareil',
        user: 'Utilisateur',
        device: 'Appareil',
        method: 'Méthode',
        route: 'Route',
        eventKey: 'Clé de l’événement',
        outcome: 'Résultat',
        httpStatus: 'Statut HTTP',
        errorCode: 'Code d’erreur',
        errorReason: 'Motif',
      },
    },
    incidentStatuses: {
      DRAFT: 'Brouillon',
      SUBMITTED: 'Soumis',
      UNDER_REVIEW: 'En traitement',
      INVESTIGATING: 'En enquête',
      PENDING_CLOSURE: 'Clôture proposée',
      CLOSED: 'Clôturé',
      REJECTED: 'Rejeté',
    },
    capaStatuses: {
      OPEN: 'Ouverte',
      IN_PROGRESS: 'En cours',
      COMPLETED: 'Réalisée',
      VERIFIED: 'Vérifiée',
      CLOSED: 'Clôturée',
      CANCELLED: 'Annulée',
    },
    capaTypes: { CORRECTIVE: 'Corrective', PREVENTIVE: 'Préventive' },
    capaPriorities: { LOW: 'Faible', MEDIUM: 'Moyenne', HIGH: 'Élevée', CRITICAL: 'Critique' },
    riskStatuses: { ACTIVE: 'Actif', ARCHIVED: 'Archivé' },
    inspectionStatuses: {
      PLANNED: 'Planifiée',
      IN_PROGRESS: 'En cours',
      COMPLETED: 'Terminée',
      CLOSED: 'Clôturée',
      CANCELLED: 'Annulée',
    },
    syncOutcomes: {
      ACCEPTED: 'Accepté',
      REPLAYED: 'Rejoué',
      REFUSED: 'Refusé',
      CONFLICT: 'Conflit',
    },
    yes: 'Oui',
    no: 'Non',
  },
  en: {
    files: {
      incidents: 'incidents',
      capa: 'actions',
      risks: 'risks',
      inspections: 'inspections',
      syncReceipts: 'sync-log',
    },
    headers: {
      incidents: {
        number: 'Number',
        status: 'Status',
        company: 'Company',
        site: 'Site',
        occurredAt: 'Occurred at',
        eventType: 'Event type',
        severity: 'Severity',
        title: 'Title',
        location: 'Exact location',
        reportedBy: 'Reported by',
        submittedAt: 'Submitted at',
      },
      capa: {
        number: 'Number',
        status: 'Status',
        type: 'Type',
        priority: 'Priority',
        title: 'Title',
        site: 'Site',
        owner: 'Owner',
        dueDate: 'Due date',
        overdue: 'Overdue',
        source: 'Origin',
        createdAt: 'Created at',
      },
      risks: {
        number: 'Number',
        status: 'Status',
        site: 'Site',
        activity: 'Activity',
        hazard: 'Hazard',
        initialLevel: 'Initial level',
        residualLevel: 'Residual level',
        assessedAt: 'Assessed at',
      },
      inspections: {
        number: 'Number',
        status: 'Status',
        site: 'Site',
        template: 'Template',
        inspector: 'Inspector',
        plannedDate: 'Planned date',
        overdue: 'Overdue',
        findings: 'Findings',
      },
      syncReceipts: {
        receivedAt: 'Received at (UTC)',
        clientRecordedAt: 'Recorded on the device',
        user: 'User',
        device: 'Device',
        method: 'Method',
        route: 'Route',
        eventKey: 'Event key',
        outcome: 'Outcome',
        httpStatus: 'HTTP status',
        errorCode: 'Error code',
        errorReason: 'Reason',
      },
    },
    incidentStatuses: {
      DRAFT: 'Draft',
      SUBMITTED: 'Submitted',
      UNDER_REVIEW: 'Under review',
      INVESTIGATING: 'Under investigation',
      PENDING_CLOSURE: 'Closure proposed',
      CLOSED: 'Closed',
      REJECTED: 'Rejected',
    },
    capaStatuses: {
      OPEN: 'Open',
      IN_PROGRESS: 'In progress',
      COMPLETED: 'Done',
      VERIFIED: 'Verified',
      CLOSED: 'Closed',
      CANCELLED: 'Cancelled',
    },
    capaTypes: { CORRECTIVE: 'Corrective', PREVENTIVE: 'Preventive' },
    capaPriorities: { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' },
    riskStatuses: { ACTIVE: 'Active', ARCHIVED: 'Archived' },
    inspectionStatuses: {
      PLANNED: 'Planned',
      IN_PROGRESS: 'In progress',
      COMPLETED: 'Completed',
      CLOSED: 'Closed',
      CANCELLED: 'Cancelled',
    },
    syncOutcomes: {
      ACCEPTED: 'Accepted',
      REPLAYED: 'Replayed',
      REFUSED: 'Refused',
      CONFLICT: 'Conflict',
    },
    yes: 'Yes',
    no: 'No',
  },
};

/**
 * A text cell a spreadsheet would read as a formula (`=`, `+`, `-`, `@`, or a tab or
 * carriage return before one) is prefixed with an apostrophe: it stays text.
 */
export function neutralizeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
