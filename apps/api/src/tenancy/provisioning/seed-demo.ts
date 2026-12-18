import {
  CAPA_NUMBER_DEFAULTS,
  CHECKLIST_NUMBER_DEFAULTS,
  type ChecklistDefinition,
  checklistDefinitionSchema,
  checklistGaps,
  DOCUMENT_NUMBER_DEFAULTS,
  INCIDENT_NUMBER_DEFAULTS,
  INSPECTION_NUMBER_DEFAULTS,
  AUDIT_NUMBER_DEFAULTS,
  type DocumentType,
  type IncidentClassificationKind,
  type IsolationEnergy,
  type LocalizedLabels,
  organizationCodeSchema,
  PERMISSIONS,
  type PermissionKey,
  assessRisk,
  RISK_NUMBER_DEFAULTS,
  riskAssessmentBlockers,
  riskMatrixDefinitionSchema,
  type RiskMeasure,
  type RiskRating,
  riskMatrixGaps,
  type RiskMatrixDefinition,
  todayIn,
  addMonths,
  currentPeriod,
  type KpiDefinitionContent,
  kpiDefinitionContentSchema,
  type WorkedHoursCategory,
  PERSON_NUMBER_DEFAULTS,
  TRAINING_SESSION_NUMBER_DEFAULTS,
  TASK_ANALYSIS_NUMBER_DEFAULTS,
  PPE_ISSUE_NUMBER_DEFAULTS,
  EQUIPMENT_NUMBER_DEFAULTS,
  WASTE_LOT_NUMBER_DEFAULTS,
  WASTE_MANIFEST_NUMBER_DEFAULTS,
  SPILL_NUMBER_DEFAULTS,
  EMISSION_READING_NUMBER_DEFAULTS,
  CONTRACTOR_NUMBER_DEFAULTS,
  PERMIT_NUMBER_DEFAULTS,
  zonedLocalToUtc,
  type PermitTypeDefinition,
  permitTypeDefinitionSchema,
  permitTypeGaps,
  ppeDueOn,
  type TaskAnalysisContent,
  taskAnalysisBlockers,
} from '@qhse/shared';
import type pg from 'pg';
import { z } from 'zod';
import { formatBusinessNumber } from '../../numbering/numbering.service.js';
import { uuidv7 } from '../uuid.js';
import { insertTenant, TenantAlreadyExistsError } from './create-tenant.js';
import { insertUser } from './create-user.js';

/** Every name written by the seed starts with this label: demo data is never mistaken for real data. */
export const DEMO_LABEL = 'DÉMO';

const UNIQUE_VIOLATION = '23505';

export class DemoSeedRefusedError extends Error {
  constructor() {
    super('The demonstration seed never runs when NODE_ENV=production.');
    this.name = 'DemoSeedRefusedError';
  }
}

export const seedDemoInputSchema = z.object({
  /** Organisation code of the demonstration tenant. */
  slug: organizationCodeSchema.default('demo'),
  /** Password of every demonstration account (read from standard input by the command). */
  password: z.string(),
  /** `process.env.NODE_ENV` of the process running the seed. */
  nodeEnv: z.string().optional(),
});
export type SeedDemoInput = z.input<typeof seedDemoInputSchema>;

export interface DemoAccount {
  email: string;
  /** What the account shows in the demonstration. */
  profile: 'administrator' | 'site-manager-s1' | 'qhse-manager' | 'auditor';
}

export interface DemoSeedResult {
  tenant: { id: string; slug: string; name: string };
  accounts: DemoAccount[];
  counts: {
    companies: number;
    sites: number;
    departments: number;
    documents: number;
    documentRecipients: number;
    classificationValues: number;
    incidents: number;
    capaActions: number;
    riskMatrices: number;
    risks: number;
    checklists: number;
    inspections: number;
    audits: number;
    auditFindings: number;
    complianceFrameworks: number;
    complianceAssessments: number;
    workedHours: number;
    kpiDefinitions: number;
    people: number;
    qualificationTypes: number;
    qualifications: number;
    fitnessRecords: number;
    trainingCourses: number;
    trainingSessions: number;
    taskAnalyses: number;
    ppeItems: number;
    ppeIssues: number;
    equipmentCategories: number;
    equipment: number;
    equipmentCheckTypes: number;
    equipmentChecks: number;
    equipmentCalibrations: number;
    wasteTypes: number;
    wasteLots: number;
    wasteManifests: number;
    spills: number;
    emissionParameters: number;
    emissionPoints: number;
    emissionReadings: number;
    consumptionItems: number;
    consumptions: number;
    contractors: number;
    permitTypes: number;
    permits: number;
    isolationPoints: number;
    permitZones: number;
  };
}

interface DemoSite {
  key: 'S1' | 'S2' | 'S3';
  company: 'energy' | 'services';
  code: string;
  name: string;
  countryCode: string;
  timeZone: string;
  departments: readonly string[];
}

// Fictitious organisation: no real company, site or person.
const COMPANIES = {
  energy: { code: 'DEMO-EN', name: `${DEMO_LABEL} Énergie` },
  services: { code: 'DEMO-SV', name: `${DEMO_LABEL} Services` },
} as const;

const SITES: readonly DemoSite[] = [
  {
    key: 'S1',
    company: 'energy',
    code: 'DEMO-S1',
    name: `${DEMO_LABEL} Terminal Nord`,
    countryCode: 'CG',
    timeZone: 'Africa/Brazzaville',
    departments: ['Exploitation', 'Maintenance'],
  },
  {
    key: 'S2',
    company: 'energy',
    code: 'DEMO-S2',
    name: `${DEMO_LABEL} Base Sud`,
    countryCode: 'CG',
    timeZone: 'Africa/Brazzaville',
    departments: ['Logistique'],
  },
  {
    key: 'S3',
    company: 'services',
    code: 'DEMO-S3',
    name: `${DEMO_LABEL} Atelier Littoral`,
    countryCode: 'GA',
    timeZone: 'Africa/Libreville',
    departments: ['Atelier'],
  },
];

const DOCUMENTS: readonly {
  type: DocumentType;
  title: string;
  company: keyof typeof COMPANIES;
  site?: DemoSite['key'];
  /** Accounts the document is distributed to (P3-13); each one can read it. */
  recipients?: readonly ('siteManager' | 'qhseManager')[];
}[] = [
  { type: 'POLICY', title: `${DEMO_LABEL} Politique QHSE`, company: 'energy' },
  {
    type: 'PROCEDURE',
    title: `${DEMO_LABEL} Consignation électrique`,
    company: 'energy',
    site: 'S1',
    recipients: ['siteManager', 'qhseManager'],
  },
  {
    type: 'WORK_INSTRUCTION',
    title: `${DEMO_LABEL} Ronde de sécurité`,
    company: 'energy',
    site: 'S2',
  },
  { type: 'FORM', title: `${DEMO_LABEL} Permis de travail`, company: 'services', site: 'S3' },
];

/**
 * Incident classification (P2-01): a provisional scale, to be validated with the client
 * (decisions D-04 and D-10). Every label, in every language, starts with "DÉMO". Site S1
 * adds its own event type: the resolution on S1 shows it, the other sites do not.
 */
const CLASSIFICATION: readonly {
  kind: IncidentClassificationKind;
  code: string;
  rank: number;
  labels: LocalizedLabels;
  site?: DemoSite['key'];
}[] = [
  ...(
    [
      ['ACCIDENT', 'Accident avec blessure', 'Injury accident'],
      ['INCIDENT', 'Incident sans blessure', 'Incident without injury'],
      ['NEAR_MISS', 'Presque-accident', 'Near miss'],
      ['HAZARD', 'Situation dangereuse', 'Hazardous situation'],
      ['ENVIRONMENT', 'Événement environnemental', 'Environmental event'],
    ] as const
  ).map(([code, fr, en], index) => ({
    kind: 'EVENT_TYPE' as const,
    code,
    rank: index + 1,
    labels: { fr: `${DEMO_LABEL} ${fr}`, en: `${DEMO_LABEL} ${en}` },
  })),
  ...(
    [
      ['MINOR', 'Mineure', 'Minor'],
      ['MODERATE', 'Modérée', 'Moderate'],
      ['SERIOUS', 'Sérieuse', 'Serious'],
      ['MAJOR', 'Majeure', 'Major'],
      ['CRITICAL', 'Critique', 'Critical'],
    ] as const
  ).map(([code, fr, en], index) => ({
    kind: 'SEVERITY' as const,
    code,
    rank: index + 1,
    labels: {
      fr: `${DEMO_LABEL} ${String(index + 1)} — ${fr}`,
      en: `${DEMO_LABEL} ${String(index + 1)} — ${en}`,
    },
  })),
  {
    kind: 'EVENT_TYPE',
    code: 'SPILL',
    rank: 6,
    labels: {
      fr: `${DEMO_LABEL} Déversement au terminal`,
      en: `${DEMO_LABEL} Terminal spill`,
    },
    site: 'S1',
  },
];

/**
 * Submitted incidents (P2-02), one on S1 reported by its site manager, one on S2 reported
 * by the QHSE manager: the manager of S1 sees the first only. Fictitious events.
 */
const INCIDENTS: readonly {
  site: DemoSite['key'];
  reporter: 'siteManager' | 'qhseManager';
  eventType: string;
  severity: string;
  occurredAt: string;
  title: string;
  description: string;
  locationDetail: string;
}[] = [
  {
    site: 'S1',
    reporter: 'siteManager',
    eventType: 'SPILL',
    severity: 'MODERATE',
    occurredAt: '2026-11-18T06:40:00Z',
    title: `${DEMO_LABEL} Égouttures d’hydrocarbure au poste de chargement`,
    description: `${DEMO_LABEL} Fuite goutte à goutte sur un raccord du bras de chargement, contenue dans le bac de rétention.`,
    locationDetail: `${DEMO_LABEL} Poste de chargement 2`,
  },
  {
    site: 'S2',
    reporter: 'qhseManager',
    eventType: 'NEAR_MISS',
    severity: 'SERIOUS',
    occurredAt: '2026-11-25T13:15:00Z',
    title: `${DEMO_LABEL} Chute d’un outil depuis un échafaudage`,
    description: `${DEMO_LABEL} Une clé est tombée du deuxième niveau dans une zone balisée ; personne en dessous.`,
    locationDetail: `${DEMO_LABEL} Magasin, façade est`,
  },
];

/**
 * Role of the site manager: manages the organisation, the documents and the incident
 * classification of their site, reports and reads its incidents, reads and owns its
 * corrective actions.
 */
const SITE_MANAGER_ROLE: { name: string; permissions: readonly PermissionKey[] } = {
  name: `${DEMO_LABEL} Chef de site`,
  permissions: [
    PERMISSIONS.ORGANIZATION_READ,
    PERMISSIONS.ORGANIZATION_MANAGE,
    PERMISSIONS.DOCUMENT_READ,
    PERMISSIONS.DOCUMENT_MANAGE,
    PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
    PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE,
    PERMISSIONS.INCIDENT_READ,
    PERMISSIONS.INCIDENT_REPORT,
    PERMISSIONS.CAPA_READ,
    PERMISSIONS.PEOPLE_READ,
    PERMISSIONS.PEOPLE_MANAGE,
    PERMISSIONS.QUALIFICATION_READ,
    PERMISSIONS.QUALIFICATION_MANAGE,
    PERMISSIONS.TRAINING_READ,
    PERMISSIONS.TRAINING_MANAGE,
    PERMISSIONS.TASK_ANALYSIS_READ,
    PERMISSIONS.TASK_ANALYSIS_MANAGE,
    PERMISSIONS.PPE_READ,
    PERMISSIONS.PPE_MANAGE,
    PERMISSIONS.EQUIPMENT_READ,
    PERMISSIONS.EQUIPMENT_MANAGE,
    PERMISSIONS.EQUIPMENT_CHECK,
    PERMISSIONS.EQUIPMENT_CALIBRATE,
  ],
};

/**
 * PPE catalogue and issues (P3-11), fictitious; lifespans are examples. Issues are dated
 * from the seed day on the person's site: one renewal due today, one up to date, one
 * without renewal, one returned.
 */
const PPE_ITEMS: readonly { code: string; fr: string; en: string; months: number | null }[] = [
  { code: 'HELMET', fr: 'Casque de sécurité', en: 'Safety helmet', months: 36 },
  { code: 'SAFETY_SHOES', fr: 'Chaussures de sécurité', en: 'Safety shoes', months: 12 },
  { code: 'COVERALL', fr: 'Combinaison ignifugée', en: 'Flame-resistant coverall', months: 12 },
  { code: 'GLOVES', fr: 'Gants de manutention', en: 'Handling gloves', months: null },
];
const PPE_ISSUES: readonly {
  person: number;
  item: string;
  size: string | null;
  issuedMonthsAgo: number;
  returnedMonthsAgo?: number;
}[] = [
  { person: 1, item: 'SAFETY_SHOES', size: '42', issuedMonthsAgo: 12 },
  { person: 0, item: 'HELMET', size: 'M', issuedMonthsAgo: 2 },
  { person: 2, item: 'GLOVES', size: '8', issuedMonthsAgo: 1 },
  { person: 1, item: 'COVERALL', size: 'L', issuedMonthsAgo: 13, returnedMonthsAgo: 1 },
];

/**
 * Equipment categories and critical equipment (P4-01), fictitious. One piece is out of
 * service with its reason; the detector belongs to a measuring-instrument category.
 */
const EQUIPMENT_CATEGORIES: readonly {
  code: string;
  fr: string;
  en: string;
  measuringInstrument: boolean;
}[] = [
  { code: 'FIRE_PUMP', fr: 'Pompe incendie', en: 'Fire pump', measuringInstrument: false },
  {
    code: 'LIFTING',
    fr: 'Appareil de levage',
    en: 'Lifting appliance',
    measuringInstrument: false,
  },
  { code: 'GAS_DETECTOR', fr: 'Détecteur de gaz', en: 'Gas detector', measuringInstrument: true },
];
const EQUIPMENT: readonly {
  category: string;
  name: string;
  criticality: 'CRITICAL' | 'IMPORTANT' | 'STANDARD';
  location: string;
  serialNumber: string;
  outOfService?: string;
}[] = [
  {
    category: 'FIRE_PUMP',
    name: 'Pompe incendie principale',
    criticality: 'CRITICAL',
    location: 'Local pompes',
    serialNumber: 'DEMO-FP-001',
  },
  {
    category: 'LIFTING',
    name: 'Pont roulant de l’atelier',
    criticality: 'IMPORTANT',
    location: 'Atelier mécanique',
    serialNumber: 'DEMO-LF-001',
    outOfService: 'Câble de levage à remplacer',
  },
  {
    category: 'GAS_DETECTOR',
    name: 'Détecteur portable H2S',
    criticality: 'CRITICAL',
    location: 'Magasin HSE',
    serialNumber: 'DEMO-GD-001',
  },
];

/**
 * Types of periodic check and their plans (P4-02), fictitious: the intervals are examples
 * chosen by the client, never a regulatory period. Checks are dated from the seed day on
 * S1: the pump's monthly inspection is overdue (not usable), its flow test is due soon,
 * the crane's load test is non-conforming, the detector's calibration has reservations.
 */
const EQUIPMENT_CHECK_TYPES: readonly {
  code: string;
  fr: string;
  en: string;
  kind: 'INSPECTION' | 'MAINTENANCE' | 'TEST';
  months: number;
}[] = [
  {
    code: 'VISUAL',
    fr: 'Inspection visuelle',
    en: 'Visual inspection',
    kind: 'INSPECTION',
    months: 1,
  },
  { code: 'FLOW_TEST', fr: 'Essai de débit', en: 'Flow test', kind: 'TEST', months: 12 },
  { code: 'LOAD_TEST', fr: 'Épreuve de charge', en: 'Load test', kind: 'TEST', months: 12 },
  { code: 'BUMP_TEST', fr: 'Test au gaz', en: 'Bump test', kind: 'TEST', months: 1 },
];
const EQUIPMENT_CHECKS: readonly {
  category: string;
  type: string;
  firstDueMonthsAgo: number;
  /** Days before the seed day. */
  performedDaysAgo: number;
  result: 'CONFORMING' | 'RESERVATIONS' | 'NONCONFORMING';
  observations?: string;
}[] = [
  {
    category: 'FIRE_PUMP',
    type: 'VISUAL',
    firstDueMonthsAgo: 3,
    performedDaysAgo: 40,
    result: 'CONFORMING',
  },
  {
    category: 'FIRE_PUMP',
    type: 'FLOW_TEST',
    firstDueMonthsAgo: 12,
    performedDaysAgo: 345,
    result: 'CONFORMING',
  },
  {
    category: 'LIFTING',
    type: 'LOAD_TEST',
    firstDueMonthsAgo: 1,
    performedDaysAgo: 5,
    result: 'NONCONFORMING',
    observations: 'Usure du câble de levage constatée',
  },
  {
    category: 'GAS_DETECTOR',
    type: 'BUMP_TEST',
    firstDueMonthsAgo: 2,
    performedDaysAgo: 30,
    result: 'RESERVATIONS',
    observations: 'Alarme H2S lente à se déclencher',
  },
];

/**
 * Calibrations (P4-03) of the gas detector of S1, fictitious: the tolerance is an example
 * chosen by the client, never a regulatory value. The first one, seven months ago, was
 * within tolerance; the second, twenty days ago, found the sensor out and adjusted it, so
 * the readings in between are to review. The database computes results and due days.
 */
const EQUIPMENT_CALIBRATIONS: readonly {
  performedDaysAgo: number;
  asFound: string;
  asLeft: string | null;
  observations?: string;
}[] = [
  { performedDaysAgo: 213, asFound: '1.5', asLeft: null },
  {
    performedDaysAgo: 20,
    asFound: '3.5',
    asLeft: '0.5',
    observations: 'Capteur H2S réglé après dérive',
  },
];

/**
 * Waste types and produced lots (P4-05, D-18 provisional option A), all invented: codes,
 * labels and treatment routes are examples a client would enter, never a regulatory
 * nomenclature. Lots are on S1, dated from the seed day; one is cancelled with its reason.
 */
const WASTE_TYPES: readonly {
  code: string;
  fr: string;
  en: string;
  hazardous: boolean;
  unit: 'KG' | 'T' | 'L' | 'M3';
  routes: readonly { code: string; fr: string; en: string }[];
}[] = [
  {
    code: 'DEMO_SOILED_RAGS',
    fr: 'Chiffons et absorbants souillés',
    en: 'Soiled rags and absorbents',
    hazardous: true,
    unit: 'KG',
    routes: [
      { code: 'DEMO_ROUTE_INCINERATION', fr: 'Filière A (exemple)', en: 'Route A (example)' },
    ],
  },
  {
    code: 'DEMO_USED_OIL',
    fr: 'Huiles usagées',
    en: 'Used oil',
    hazardous: true,
    unit: 'L',
    routes: [
      { code: 'DEMO_ROUTE_REGENERATION', fr: 'Filière B (exemple)', en: 'Route B (example)' },
      { code: 'DEMO_ROUTE_INCINERATION', fr: 'Filière A (exemple)', en: 'Route A (example)' },
    ],
  },
  {
    code: 'DEMO_SCRAP_METAL',
    fr: 'Ferraille',
    en: 'Scrap metal',
    hazardous: false,
    unit: 'T',
    routes: [{ code: 'DEMO_ROUTE_RECYCLING', fr: 'Filière C (exemple)', en: 'Route C (example)' }],
  },
];
const WASTE_LOTS: readonly {
  type: string;
  quantity: string;
  producedDaysAgo: number;
  storage: string;
  cancelled?: string;
}[] = [
  {
    type: 'DEMO_SOILED_RAGS',
    quantity: '42.5',
    producedDaysAgo: 12,
    storage: 'Aire de stockage 1',
  },
  { type: 'DEMO_SOILED_RAGS', quantity: '18', producedDaysAgo: 3, storage: 'Aire de stockage 1' },
  { type: 'DEMO_USED_OIL', quantity: '600', producedDaysAgo: 20, storage: 'Bac de rétention 2' },
  { type: 'DEMO_SCRAP_METAL', quantity: '1.25', producedDaysAgo: 7, storage: 'Parc à ferraille' },
  {
    type: 'DEMO_USED_OIL',
    quantity: '200',
    producedDaysAgo: 5,
    storage: 'Bac de rétention 2',
    cancelled: 'Saisie en double du lot précédent',
  },
];

/**
 * Contractors (P3-12, D-17 provisional: the client enters everything), fictitious: one
 * qualified, one pending with a required document still missing, one suspended. The
 * person of S3 works for the first; the contractors hours of S3, last month, are detailed
 * per contractor and sum to the month's total (D-11).
 */
const CONTRACTORS: readonly {
  name: string;
  activity: string;
  documents: readonly { title: string; required: boolean }[];
  status: 'PENDING' | 'QUALIFIED' | 'SUSPENDED';
  hours?: number;
}[] = [
  {
    name: `${DEMO_LABEL} Levage Atlantique`,
    activity: `${DEMO_LABEL} Levage et manutention`,
    documents: [{ title: `${DEMO_LABEL} Plan de prévention signé`, required: false }],
    status: 'QUALIFIED',
    hours: 600,
  },
  {
    name: `${DEMO_LABEL} Nettoyage Industriel du Littoral`,
    activity: `${DEMO_LABEL} Nettoyage de cuves`,
    documents: [{ title: `${DEMO_LABEL} Attestation d’assurance`, required: true }],
    status: 'PENDING',
  },
  {
    name: `${DEMO_LABEL} Transports Côtiers`,
    activity: `${DEMO_LABEL} Transport de personnel`,
    documents: [],
    status: 'SUSPENDED',
    hours: 360,
  },
  {
    name: `${DEMO_LABEL} Collecte et Valorisation`,
    activity: `${DEMO_LABEL} Collecte de déchets (exemple)`,
    documents: [],
    status: 'QUALIFIED',
  },
];
const CONTRACTOR_WORKER = 4;

/**
 * A removal manifest (P4-06, D-18 provisional option A): a draft of S1 for the oldest lot
 * of soiled rags, collected by the waste collector of the register. Carrier, destination
 * and route are invented; the number is internal.
 */
const WASTE_MANIFEST = {
  lot: 0,
  collector: 3,
  carrier: 'Transports du Littoral (exemple)',
  destination: 'Centre de traitement (exemple)',
  route: 'DEMO_ROUTE_INCINERATION',
} as const;
const CONTRACTOR_HOURS = { site: 'S3', monthsBack: 1 } as const;

/**
 * A spill (P4-07, D-18 provisional option A): a small leak of S1, contained and linked to
 * the incident of the site. Product, quantity and measures are invented; no threshold.
 */
const SPILL = {
  hoursAgo: 30,
  product: 'Gazole (exemple)',
  quantity: '120.000',
  unit: 'L',
  media: ['SOIL'],
  location: 'Aire de dépotage, bac 2',
  description: 'Fuite d’un flexible pendant un dépotage.',
  containment: 'Vanne fermée, boudins absorbants posés autour de la flaque.',
} as const;

/**
 * Emissions (P4-08, D-18 provisional option A): one discharge point of S1, two parameters,
 * an internal limit of invented origin and three readings, the last over the limit. No
 * legal limit value, no nomenclature, no emission factor: every number is an example.
 */
const EMISSIONS = {
  parameters: [
    { code: 'DEMO_PH', fr: 'pH (exemple)', en: 'pH (example)', unit: 'pH' },
    { code: 'DEMO_HC', fr: 'Hydrocarbures (exemple)', en: 'Hydrocarbons (example)', unit: 'mg/L' },
  ],
  point: { code: 'REJ-01', name: 'Sortie du séparateur', kind: 'LIQUID' },
  limit: { parameter: 'DEMO_HC', daysAgo: 120, maxValue: '10', origin: 'Seuil interne (exemple)' },
  readings: [
    { parameter: 'DEMO_HC', daysAgo: 60, value: '4.2' },
    { parameter: 'DEMO_PH', daysAgo: 60, value: '7.1' },
    { parameter: 'DEMO_HC', daysAgo: 5, value: '12.5' },
  ],
} as const;

/**
 * Consumptions (P4-09, D-18 provisional option A): three invented items and the months of
 * S1, counted back from its clock. Two months ago is complete and validated; last month
 * lacks its fuel, so that the screen shows a month to finish. No emission factor.
 */
const CONSUMPTION_ITEMS = [
  { code: 'DEMO_EAU', fr: 'Eau (exemple)', en: 'Water (example)', unit: 'm3' },
  { code: 'DEMO_ELEC', fr: 'Électricité (exemple)', en: 'Electricity (example)', unit: 'kWh' },
  { code: 'DEMO_GAZOLE', fr: 'Gazole (exemple)', en: 'Diesel (example)', unit: 'L' },
] as const;
const CONSUMPTIONS: readonly {
  monthsBack: number;
  quantities: Partial<Record<(typeof CONSUMPTION_ITEMS)[number]['code'], string>>;
  validated: boolean;
}[] = [
  {
    monthsBack: 2,
    quantities: { DEMO_EAU: '412.5', DEMO_ELEC: '18250', DEMO_GAZOLE: '3400' },
    validated: true,
  },
  { monthsBack: 1, quantities: { DEMO_EAU: '398', DEMO_ELEC: '17980' }, validated: false },
];

/**
 * Permit types (P3-05, D-15 option A, provisional): four generic types of the tenant,
 * labelled "(à valider)": a practitioner reviews them before any pilot. Durations, numbers
 * of approvers and conditions are examples, not requirements. Separation of duties is
 * strict (D-15). Step identifiers are fixed so a later version keeps them.
 */
const PERMIT_TYPES: readonly {
  code: string;
  fr: string;
  en: string;
  hours: number;
  extensions: number;
  approvers: number;
  qualification: string;
  checklist: boolean;
  lockout: boolean;
}[] = [
  {
    code: 'HOT_WORK',
    fr: 'Travail à chaud',
    en: 'Hot work',
    hours: 12,
    extensions: 1,
    approvers: 2,
    qualification: 'HOT_WORK',
    checklist: true,
    lockout: false,
  },
  {
    code: 'CONFINED_SPACE',
    fr: 'Entrée en espace confiné',
    en: 'Confined space entry',
    hours: 8,
    extensions: 1,
    approvers: 2,
    qualification: 'CONFINED_SPACE',
    checklist: true,
    lockout: true,
  },
  {
    code: 'WORK_AT_HEIGHT',
    fr: 'Travail en hauteur',
    en: 'Work at height',
    hours: 12,
    extensions: 2,
    approvers: 1,
    qualification: 'WORK_AT_HEIGHT',
    checklist: false,
    lockout: false,
  },
  {
    code: 'ELECTRICAL',
    fr: 'Travaux électriques',
    en: 'Electrical work',
    hours: 8,
    extensions: 1,
    approvers: 1,
    qualification: 'ELECTRICAL',
    checklist: false,
    lockout: true,
  },
];

/** Work zones of the site of the permits (P3-08): each permit is placed in one. */
const PERMIT_ZONES = [
  { code: 'PRODUCT_LINE', name: `${DEMO_LABEL} Ligne produit` },
  { code: 'TANK_FARM', name: `${DEMO_LABEL} Parc de stockage` },
] as const;

/** Isolation points of the submitted hot work permit (P3-07): the line around the valve. */
const PERMIT_ISOLATION_POINTS = [
  {
    equipment: `${DEMO_LABEL} Vanne V-11 amont de la ligne produit`,
    energy: 'CHEMICAL',
    method: 'Vanne fermée, chaîne et cadenas',
    lockNumber: 'DEMO-C01',
  },
  {
    equipment: `${DEMO_LABEL} Vanne V-13 aval de la ligne produit`,
    energy: 'CHEMICAL',
    method: 'Vanne fermée, chaîne et cadenas',
    lockNumber: 'DEMO-C02',
  },
  {
    equipment: `${DEMO_LABEL} Disjoncteur de la pompe de transfert P-4`,
    energy: 'ELECTRICAL',
    method: 'Disjoncteur ouvert, cadenas et étiquette',
    lockNumber: 'DEMO-C03',
  },
] as const satisfies readonly {
  equipment: string;
  energy: IsolationEnergy;
  method: string;
  lockNumber: string;
}[];

/**
 * Qualification types (P3-02, D-15 provisional): fictitious reference values, to be
 * validated by the client; the durations are examples, not requirements.
 */
const QUALIFICATION_TYPES: readonly {
  code: string;
  fr: string;
  en: string;
  months: number | null;
}[] = [
  { code: 'HOT_WORK', fr: 'Travail à chaud', en: 'Hot work', months: 12 },
  { code: 'CONFINED_SPACE', fr: 'Espace confiné', en: 'Confined space', months: 24 },
  { code: 'WORK_AT_HEIGHT', fr: 'Travail en hauteur', en: 'Work at height', months: 36 },
  { code: 'ELECTRICAL', fr: 'Habilitation électrique', en: 'Electrical work', months: 36 },
];

/**
 * Qualifications and fitness of the demo people (P3-02), dated from the seed day on the
 * person's site: one valid, one expired, one without proof of fitness. Status only, no
 * medical detail (D-14 option A).
 */
const QUALIFICATIONS: readonly { person: number; type: string; obtainedMonthsAgo: number }[] = [
  { person: 0, type: 'HOT_WORK', obtainedMonthsAgo: 6 },
  { person: 0, type: 'CONFINED_SPACE', obtainedMonthsAgo: 30 },
  { person: 1, type: 'WORK_AT_HEIGHT', obtainedMonthsAgo: 2 },
  { person: 3, type: 'ELECTRICAL', obtainedMonthsAgo: 12 },
];
const FITNESS: readonly {
  person: number;
  status: 'FIT' | 'FIT_WITH_RESTRICTIONS' | 'UNFIT';
  assessedMonthsAgo: number;
  validMonths: number | null;
}[] = [
  { person: 0, status: 'FIT', assessedMonthsAgo: 2, validMonths: 12 },
  { person: 1, status: 'FIT_WITH_RESTRICTIONS', assessedMonthsAgo: 1, validMonths: 6 },
  { person: 3, status: 'UNFIT', assessedMonthsAgo: 1, validMonths: null },
];

/**
 * Training catalogue (P3-03), fictitious: one course delivers a qualification type, the
 * other none. A session of the first is planned on S1 a week after the seed, with two
 * people of the site registered; it is validated through the application.
 */
const TRAINING_COURSES: readonly {
  code: string;
  fr: string;
  en: string;
  type: string | null;
  months: number | null;
}[] = [
  {
    code: 'HOT_WORK_BASICS',
    fr: 'Travail à chaud — fondamentaux',
    en: 'Hot work basics',
    type: 'HOT_WORK',
    months: null,
  },
  {
    code: 'H2S_AWARENESS',
    fr: 'Sensibilisation H2S',
    en: 'H2S awareness',
    type: null,
    months: null,
  },
];
const TRAINING_SESSION = {
  course: 'HOT_WORK_BASICS',
  site: 'S1',
  inDays: 7,
  days: 2,
  trainer: `${DEMO_LABEL} Organisme de formation`,
  participants: [1, 2],
} as const;

/**
 * People of the register (P3-01), fictitious: professional identity only. The first one
 * on S1 is the site manager, whose account is linked.
 */
const PEOPLE: readonly {
  site: DemoSite['key'];
  lastName: string;
  firstName: string;
  employeeNumber: string | null;
  linkSiteManager?: true;
}[] = [
  {
    site: 'S1',
    lastName: `${DEMO_LABEL} Mabiala`,
    firstName: 'Aline',
    employeeNumber: 'DEMO-0001',
    linkSiteManager: true,
  },
  { site: 'S1', lastName: `${DEMO_LABEL} Okemba`, firstName: 'Bruno', employeeNumber: 'DEMO-0002' },
  { site: 'S1', lastName: `${DEMO_LABEL} Ngoma`, firstName: 'Carine', employeeNumber: null },
  {
    site: 'S2',
    lastName: `${DEMO_LABEL} Loemba`,
    firstName: 'Didier',
    employeeNumber: 'DEMO-0004',
  },
  { site: 'S3', lastName: `${DEMO_LABEL} Nzé`, firstName: 'Estelle', employeeNumber: 'DEMO-0005' },
];

/**
 * A corrective action (P2-06) from the incident of S1, owned by its site manager, due two
 * weeks after the seed on the site's calendar. Fictitious.
 */
const CAPA_ACTION = {
  incident: 0,
  type: 'CORRECTIVE',
  priority: 'HIGH',
  title: `${DEMO_LABEL} Remplacer le joint du raccord du bras de chargement`,
  description: `${DEMO_LABEL} Remplacer le joint usé et vérifier le serrage des raccords voisins.`,
  dueInDays: 14,
} as const;

/**
 * The tenant's risk matrix (P2-08): 5 × 5, four levels, published. Provisional content to be
 * validated by the client (D-04): every label says so.
 */
const RISK_SCALE = (fr: string[], en: string[]) =>
  fr.map((label, index) => ({
    labels: { fr: `${DEMO_LABEL} ${label}`, en: `DEMO ${en[index] ?? ''}` },
  }));
const RISK_MATRIX: RiskMatrixDefinition = riskMatrixDefinitionSchema.parse({
  likelihood: RISK_SCALE(
    ['Très improbable', 'Improbable', 'Possible', 'Probable', 'Quasi certain'],
    ['Very unlikely', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  ),
  severity: RISK_SCALE(
    ['Négligeable', 'Mineure', 'Modérée', 'Majeure', 'Catastrophique'],
    ['Negligible', 'Minor', 'Moderate', 'Major', 'Catastrophic'],
  ),
  levels: [
    ['LOW', 'Faible — à valider', 'Low — to be validated', 'green', false],
    ['MEDIUM', 'Moyen — à valider', 'Medium — to be validated', 'yellow', false],
    ['HIGH', 'Élevé — à valider', 'High — to be validated', 'orange', true],
    ['CRITICAL', 'Critique — à valider', 'Critical — to be validated', 'red', true],
  ].map(([code, fr, en, color, requiresMeasures]) => ({
    code,
    labels: { fr: `${DEMO_LABEL} ${String(fr)}`, en: `DEMO ${String(en)}` },
    color,
    requiresMeasures,
  })),
  grid: Array.from({ length: 5 }, (_, l) =>
    Array.from({ length: 5 }, (_, s) => {
      const score = (l + 1) * (s + 1);
      return score <= 4 ? 'LOW' : score <= 9 ? 'MEDIUM' : score <= 15 ? 'HIGH' : 'CRITICAL';
    }),
  ),
});
if (riskMatrixGaps(RISK_MATRIX).length > 0)
  throw new Error('The demonstration matrix is incomplete');

/** Two risks of the register, each with an assessment validated on the matrix above. */
const RISKS: readonly {
  site: DemoSite['key'];
  activity: string;
  hazard: string;
  consequences: string;
  initial: RiskRating;
  residual: RiskRating;
  measures: RiskMeasure[];
}[] = [
  {
    site: 'S1',
    activity: `${DEMO_LABEL} Chargement des citernes`,
    hazard: `${DEMO_LABEL} Débordement de produit`,
    consequences: `${DEMO_LABEL} Pollution du sol, risque d’incendie.`,
    initial: { likelihood: 3, severity: 4 },
    residual: { likelihood: 2, severity: 3 },
    measures: [
      { description: `${DEMO_LABEL} Détecteur de niveau haut`, status: 'EXISTING' },
      { description: `${DEMO_LABEL} Bac de rétention sous le bras`, status: 'PLANNED' },
    ],
  },
  {
    site: 'S2',
    activity: `${DEMO_LABEL} Manutention au chariot élévateur`,
    hazard: `${DEMO_LABEL} Heurt d’un piéton`,
    consequences: `${DEMO_LABEL} Blessure grave.`,
    initial: { likelihood: 3, severity: 5 },
    residual: { likelihood: 2, severity: 5 },
    measures: [{ description: `${DEMO_LABEL} Allées piétonnes balisées`, status: 'EXISTING' }],
  },
];
for (const risk of RISKS) {
  if (riskAssessmentBlockers(RISK_MATRIX, risk).length > 0) {
    throw new Error('A demonstration risk cannot be validated on the demonstration matrix');
  }
}

/**
 * A task analysis (P3-04) of S1, written by its site manager and validated by the QHSE
 * manager on the matrix above. Fictitious; step and hazard ids are drawn at seed time.
 */
const TASK_ANALYSIS = {
  site: 'S1',
  title: `${DEMO_LABEL} Remplacement d’une vanne sur ligne produit`,
  team: `${DEMO_LABEL} Équipe maintenance mécanique, chef de quart`,
  steps: [
    {
      description: `${DEMO_LABEL} Consigner et purger la ligne`,
      hazard: `${DEMO_LABEL} Retour de pression, projection de produit`,
      initial: { likelihood: 3, severity: 4 },
      measures: [
        `${DEMO_LABEL} Consignation verrouillée des vannes amont et aval`,
        `${DEMO_LABEL} Purge et contrôle de pression nulle avant ouverture`,
      ],
      residual: { likelihood: 1, severity: 4 },
    },
    {
      description: `${DEMO_LABEL} Déposer et remplacer la vanne`,
      hazard: `${DEMO_LABEL} Chute de la charge pendant la manutention`,
      initial: { likelihood: 3, severity: 4 },
      measures: [
        `${DEMO_LABEL} Élingues contrôlées et adaptées à la masse`,
        `${DEMO_LABEL} Zone balisée sous la charge`,
      ],
      residual: { likelihood: 2, severity: 3 },
    },
  ],
} as const;
function taskAnalysisContent(): TaskAnalysisContent {
  return {
    steps: TASK_ANALYSIS.steps.map((step) => ({
      id: uuidv7(),
      description: step.description,
      hazards: [
        {
          id: uuidv7(),
          description: step.hazard,
          initial: step.initial,
          measures: step.measures.map((description) => ({ description })),
          residual: step.residual,
          justification: null,
        },
      ],
    })),
  };
}
if (taskAnalysisBlockers(RISK_MATRIX, taskAnalysisContent()).length > 0) {
  throw new Error(
    'The demonstration task analysis cannot be submitted on the demonstration matrix',
  );
}

/** A checklist template of the tenant, published: two sections, six points (fixed ids). */
const CHECKLIST_TITLE = {
  fr: `${DEMO_LABEL} Inspection sécurité du poste — à valider`,
  en: `DEMO Workstation safety inspection — to be validated`,
};
const checklistPoint = (
  n: number,
  fr: string,
  en: string,
  response: ChecklistDefinition['sections'][number]['points'][number]['response'],
  photoRequired = false,
) => ({
  id: `0193d000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`,
  labels: { fr: `${DEMO_LABEL} ${fr}`, en: `DEMO ${en}` },
  response,
  required: true,
  photoRequired,
});
const CHECKLIST: ChecklistDefinition = checklistDefinitionSchema.parse({
  sections: [
    {
      id: '0193d000-0000-7000-8000-000000000001',
      labels: { fr: `${DEMO_LABEL} Accès et balisage`, en: 'DEMO Access and barriers' },
      points: [
        checklistPoint(1, 'Zone de travail balisée', 'Work area marked out', {
          type: 'CONFORMITY',
        }),
        checklistPoint(2, 'Permis de travail affiché', 'Work permit displayed', {
          type: 'CONFORMITY',
        }),
        checklistPoint(
          3,
          'Pression de l’extincteur',
          'Extinguisher pressure',
          { type: 'NUMBER', unit: 'bar', min: 0, max: 20 },
          true,
        ),
      ],
    },
    {
      id: '0193d000-0000-7000-8000-000000000002',
      labels: { fr: `${DEMO_LABEL} Équipements de protection`, en: 'DEMO Protective equipment' },
      points: [
        checklistPoint(4, 'Casque et chaussures portés', 'Helmet and shoes worn', {
          type: 'CONFORMITY',
        }),
        checklistPoint(5, 'Détecteur de gaz étalonné', 'Gas detector calibrated', {
          type: 'CONFORMITY',
        }),
        checklistPoint(6, 'Observations', 'Remarks', { type: 'TEXT' }),
      ],
    },
  ],
});
if (checklistGaps(CHECKLIST).length > 0)
  throw new Error('The demonstration checklist is incomplete');

/**
 * Inspections (P2-11) on the demonstration checklist, done by the QHSE manager: one planned
 * on S2 a week after the seed, one under way on S1 with two answers saved, the second "not
 * compliant". None is completed: point 3 asks for a photo, and the seed writes no file.
 */
const INSPECTIONS = [
  { site: 'S2', inDays: 7, answers: [] },
  {
    site: 'S1',
    inDays: 0,
    answers: [
      { point: 1, value: 'COMPLIANT', comment: null },
      {
        point: 2,
        value: 'NON_COMPLIANT',
        comment: `${DEMO_LABEL} Permis de travail absent du poste au passage.`,
      },
    ],
  },
] as const;

/**
 * Internal audits (P3-09), fictitious, led by the QHSE manager (no person record: independent
 * of every site): next month's audit of S2 planned, last week's audit of S1 completed with
 * its findings and conclusion, so that the programme, the report and the CAPA sources show.
 */
const AUDITS = [
  {
    site: 'S2',
    inDays: 30,
    title: `${DEMO_LABEL} Audit interne SST du dépôt`,
    scope: `${DEMO_LABEL} Exploitation du dépôt : accès, consignation, permis de travail.`,
    findings: [],
    conclusion: null,
  },
  {
    site: 'S1',
    inDays: -7,
    title: `${DEMO_LABEL} Audit interne SST du terminal`,
    scope: `${DEMO_LABEL} Exploitation du terminal : balisage, permis de travail, EPI.`,
    findings: [
      {
        classification: 'MAJOR_NONCONFORMITY',
        point: 2,
        description: `${DEMO_LABEL} Travaux en cours sans permis de travail affiché au poste.`,
        requirement: `${DEMO_LABEL} Procédure permis de travail §4`,
      },
      {
        classification: 'OBSERVATION',
        point: 1,
        description: `${DEMO_LABEL} Balisage présent mais ruban décoloré par endroits.`,
        requirement: null,
      },
      {
        classification: 'STRENGTH',
        point: null,
        description: `${DEMO_LABEL} Causerie sécurité tenue chaque matin, émargement à jour.`,
        requirement: null,
      },
    ],
    conclusion: `${DEMO_LABEL} Système maîtrisé dans l’ensemble ; l’affichage des permis est à reprendre sans délai.`,
  },
] as const;

/**
 * Compliance register (P3-10, D-16 option A): an internal requirement set invented for the
 * demonstration — never the text of a standard — published and applied to S1, with three
 * assessments (one partial, linked to the major finding of the completed audit), one left
 * not assessed. The register is a self-assessment, neither a certification nor a guarantee.
 */
const COMPLIANCE_FRAMEWORK = {
  code: 'DEMO-HSE',
  title: `${DEMO_LABEL} Exigences HSE internes`,
  label: '2026',
  requirements: [
    {
      clause: 'HSE-01',
      text: `${DEMO_LABEL} La politique HSE signée est affichée sur chaque site.`,
    },
    {
      clause: 'HSE-02',
      text: `${DEMO_LABEL} Tout travail à risque est couvert par un permis affiché au poste.`,
    },
    {
      clause: 'HSE-03',
      text: `${DEMO_LABEL} Les EPI remis sont tracés et renouvelés avant leur échéance.`,
    },
    {
      clause: 'HSE-04',
      text: `${DEMO_LABEL} Les produits dangereux sont stockés dans une zone de rétention dédiée.`,
    },
  ],
  assessments: [
    {
      clause: 'HSE-01',
      status: 'COMPLIANT',
      daysAgo: 10,
      evidence: `${DEMO_LABEL} Politique signée affichée à l’accueil et en salle de contrôle.`,
      finding: false,
    },
    {
      clause: 'HSE-02',
      status: 'PARTIAL',
      daysAgo: 6,
      evidence: `${DEMO_LABEL} Permis délivrés, mais non affichés au poste lors de l’audit interne.`,
      finding: true,
    },
    {
      clause: 'HSE-04',
      status: 'NOT_APPLICABLE',
      daysAgo: 10,
      evidence: `${DEMO_LABEL} Aucun produit dangereux stocké sur le terminal.`,
      finding: false,
    },
  ],
} as const;

/**
 * Worked hours (P2-12), fictitious: the three months before the seed on S3, the oldest
 * validated, one with no contractor (zero, not "not entered"); last month on S1 with its own
 * staff only, so that the screen shows a month incomplete and ready to be finished. Months
 * are counted back from each site's clock; S2 and the other months of S1 stay empty.
 */
const WORKED_HOURS: readonly {
  site: DemoSite['key'];
  monthsBack: number;
  hours: Partial<Record<WorkedHoursCategory, number>>;
  validated: boolean;
}[] = [
  { site: 'S3', monthsBack: 3, hours: { OWN_STAFF: 6_240, CONTRACTORS: 1_180 }, validated: true },
  { site: 'S3', monthsBack: 2, hours: { OWN_STAFF: 6_080, CONTRACTORS: 0 }, validated: false },
  { site: 'S3', monthsBack: 1, hours: { OWN_STAFF: 6_310, CONTRACTORS: 960 }, validated: false },
  { site: 'S1', monthsBack: 1, hours: { OWN_STAFF: 18_400 }, validated: false },
];

/**
 * Indicators (P2-13): candidate definitions, to be validated by the organisation (decision
 * D-11): the factor of a rate is theirs to choose, and the same rate is offered per
 * 1 000 000 and per 200 000 hours to show it. Each applies from January of last year.
 */
const KPI_DEFINITIONS: readonly { code: string; content: KpiDefinitionContent }[] = [
  {
    code: 'DEMO-TF',
    content: {
      name: {
        fr: `${DEMO_LABEL} Taux de fréquence des accidents (à valider)`,
        en: `${DEMO_LABEL} Accident frequency rate (to be validated)`,
      },
      unit: { fr: 'par million d’heures', en: 'per million hours' },
      kind: 'LAGGING',
      formula: 'RATE',
      numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
      denominator: { source: 'WORKED_HOURS', population: 'ALL' },
      factor: 1_000_000,
      decimals: 2,
    },
  },
  {
    code: 'DEMO-TF200K',
    content: {
      name: {
        fr: `${DEMO_LABEL} Taux de fréquence des accidents, base 200 000 h (à valider)`,
        en: `${DEMO_LABEL} Accident frequency rate, 200,000 h basis (to be validated)`,
      },
      unit: { fr: 'par 200 000 heures', en: 'per 200,000 hours' },
      kind: 'LAGGING',
      formula: 'RATE',
      numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
      denominator: { source: 'WORKED_HOURS', population: 'ALL' },
      factor: 200_000,
      decimals: 2,
    },
  },
  {
    code: 'DEMO-NEARMISS',
    content: {
      name: {
        fr: `${DEMO_LABEL} Presqu’accidents déclarés (à valider)`,
        en: `${DEMO_LABEL} Near misses reported (to be validated)`,
      },
      unit: { fr: 'événements', en: 'events' },
      kind: 'LEADING',
      formula: 'COUNT',
      numerator: { source: 'INCIDENTS', eventTypes: ['NEAR_MISS'], severities: [] },
      denominator: null,
      factor: null,
      decimals: 0,
    },
  },
  {
    code: 'DEMO-CAPA-ONTIME',
    content: {
      name: {
        fr: `${DEMO_LABEL} Actions réalisées dans les délais (à valider)`,
        en: `${DEMO_LABEL} Actions completed on time (to be validated)`,
      },
      unit: { fr: '%', en: '%' },
      kind: 'LEADING',
      formula: 'PERCENTAGE',
      numerator: { source: 'ACTIONS_DUE', completedOnTime: true },
      denominator: { source: 'ACTIONS_DUE', completedOnTime: false },
      factor: null,
      decimals: 1,
    },
  },
  {
    code: 'DEMO-INSPECTIONS',
    content: {
      name: {
        fr: `${DEMO_LABEL} Inspections réalisées (à valider)`,
        en: `${DEMO_LABEL} Inspections completed (to be validated)`,
      },
      unit: { fr: '%', en: '%' },
      kind: 'LEADING',
      formula: 'PERCENTAGE',
      numerator: { source: 'INSPECTIONS_PLANNED', completed: true },
      denominator: { source: 'INSPECTIONS_PLANNED', completed: false },
      factor: null,
      decimals: 1,
    },
  },
  // Environmental measures (P4-10): quantities in the tenant's own unit, never converted.
  {
    code: 'DEMO-USED-OIL',
    content: {
      name: {
        fr: `${DEMO_LABEL} Huiles usagées produites (à valider)`,
        en: `${DEMO_LABEL} Used oil produced (to be validated)`,
      },
      unit: { fr: 'unité du type de déchet', en: 'unit of the waste type' },
      kind: 'LAGGING',
      formula: 'COUNT',
      numerator: { source: 'WASTE_PRODUCED', wasteType: 'DEMO_USED_OIL' },
      denominator: null,
      factor: null,
      decimals: 1,
    },
  },
  {
    code: 'DEMO-SPILLS',
    content: {
      name: {
        fr: `${DEMO_LABEL} Déversements survenus (à valider)`,
        en: `${DEMO_LABEL} Spills that occurred (to be validated)`,
      },
      unit: { fr: 'déversements', en: 'spills' },
      kind: 'LAGGING',
      formula: 'COUNT',
      numerator: { source: 'SPILLS', media: [] },
      denominator: null,
      factor: null,
      decimals: 0,
    },
  },
  {
    code: 'DEMO-EXCEEDANCES',
    content: {
      name: {
        fr: `${DEMO_LABEL} Relevés en dépassement (à valider)`,
        en: `${DEMO_LABEL} Readings exceeding a limit (to be validated)`,
      },
      unit: { fr: '%', en: '%' },
      kind: 'LAGGING',
      formula: 'PERCENTAGE',
      numerator: { source: 'EMISSION_READINGS', parameters: [], exceededOnly: true },
      denominator: { source: 'EMISSION_READINGS', parameters: [], exceededOnly: false },
      factor: null,
      decimals: 1,
    },
  },
  {
    code: 'DEMO-WATER',
    content: {
      name: {
        fr: `${DEMO_LABEL} Eau consommée (à valider)`,
        en: `${DEMO_LABEL} Water consumed (to be validated)`,
      },
      unit: { fr: 'unité du poste', en: 'unit of the item' },
      kind: 'LAGGING',
      formula: 'COUNT',
      numerator: { source: 'CONSUMPTION', item: 'DEMO_EAU' },
      denominator: null,
      factor: null,
      decimals: 1,
    },
  },
];

/** The month `count` months before `period`: `2026-01` minus 2 is `2025-11`. */
function periodBefore(period: string, count: number): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) - count;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}

const VIA = JSON.stringify({ via: 'demo-seed' });

/**
 * Creates a demonstration tenant, labelled "DÉMO" in every name: two companies, three
 * sites in two countries, departments, documents, an incident classification, two
 * incidents, a corrective action, a published risk matrix, two assessed risks, a published checklist template, two inspections, two audits, worked hours, candidate indicators, and four
 * accounts showing the access scopes (administrator, site manager limited to S1, QHSE
 * manager, auditor).
 *
 * Refused when NODE_ENV=production, before any query. Everything is written in one
 * transaction: a failure leaves nothing behind. Needs a connection of the OWNER role.
 */
export async function seedDemo(
  client: Pick<pg.ClientBase, 'query'>,
  input: SeedDemoInput,
  hashPassword: (password: string) => Promise<string>,
): Promise<DemoSeedResult> {
  const { slug, password, nodeEnv } = seedDemoInputSchema.parse(input);
  if (nodeEnv === 'production') throw new DemoSeedRefusedError();

  await client.query('BEGIN');
  try {
    const result = await insertDemo(client, slug, password, hashPassword);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
      throw new TenantAlreadyExistsError(slug);
    }
    throw error;
  }
}

async function insertDemo(
  client: Pick<pg.ClientBase, 'query'>,
  slug: string,
  password: string,
  hashPassword: (password: string) => Promise<string>,
): Promise<DemoSeedResult> {
  const tenant = await insertTenant(client, { slug, name: `${DEMO_LABEL} — ${slug}` });
  const tenantId = tenant.id;
  const audit = (action: string, type: string, id: string, transition?: [string, string]) =>
    client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
       VALUES ($1, $2, 'SYSTEM', $3, $4, $5, $6, $7, $8)`,
      [uuidv7(), tenantId, action, type, id, transition?.[0] ?? null, transition?.[1] ?? null, VIA],
    );
  // Business numbers drawn like the API does (ADR 0004 § 2).
  const drawNumber = async (key: string, defaults: { prefix: string; padding: number }) => {
    const drawn = await client.query<{ prefix: string; padding: number; last_value: number }>(
      `INSERT INTO number_sequences (tenant_id, sequence_key, prefix, padding, last_value)
       VALUES ($1::uuid, $2, $3, $4, 1)
       ON CONFLICT (tenant_id, sequence_key)
       DO UPDATE SET last_value = number_sequences.last_value + 1, updated_at = now()
       RETURNING prefix, padding, last_value`,
      [tenantId, key, defaults.prefix, defaults.padding],
    );
    const row = drawn.rows[0];
    if (!row) throw new Error('Number sequence not drawn');
    return formatBusinessNumber({ prefix: row.prefix, padding: row.padding }, row.last_value);
  };

  // Organisation.
  const companyIds = {} as Record<keyof typeof COMPANIES, string>;
  for (const [key, company] of Object.entries(COMPANIES) as [
    keyof typeof COMPANIES,
    (typeof COMPANIES)[keyof typeof COMPANIES],
  ][]) {
    const id = uuidv7();
    await client.query(
      'INSERT INTO companies (id, tenant_id, code, name) VALUES ($1, $2, $3, $4)',
      [id, tenantId, company.code, company.name],
    );
    await audit('company.created', 'company', id);
    companyIds[key] = id;
  }
  const siteIds = {} as Record<DemoSite['key'], string>;
  let departments = 0;
  for (const site of SITES) {
    const id = uuidv7();
    await client.query(
      `INSERT INTO sites (id, tenant_id, company_id, code, name, country_code, time_zone, currency_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'XAF')`,
      [
        id,
        tenantId,
        companyIds[site.company],
        site.code,
        site.name,
        site.countryCode,
        site.timeZone,
      ],
    );
    await audit('site.created', 'site', id);
    siteIds[site.key] = id;
    for (const name of site.departments) {
      const departmentId = uuidv7();
      await client.query(
        'INSERT INTO departments (id, tenant_id, site_id, name) VALUES ($1, $2, $3, $4)',
        [departmentId, tenantId, id, name],
      );
      await audit('department.created', 'department', departmentId);
      departments += 1;
    }
  }

  // Accounts. The domain is reserved for examples (RFC 2606): no real address.
  const account = (local: string) => `${local}@${slug}.example.test`;
  const administrator = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('admin'), password, administrator: true },
    hashPassword,
  );
  const siteManager = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('chef.s1'), password },
    hashPassword,
  );
  const qhseManager = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('qhse'), password },
    hashPassword,
  );
  const auditor = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('auditeur'), password },
    hashPassword,
  );

  const siteManagerRole = uuidv7();
  await client.query(
    `INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)`,
    [
      siteManagerRole,
      tenantId,
      SITE_MANAGER_ROLE.name,
      'Gère l’organisation, les documents et la classification des incidents de son site ; déclare et consulte ses incidents ; consulte et mène ses actions correctives ; tient le registre des intervenants de son site.',
    ],
  );
  for (const permission of SITE_MANAGER_ROLE.permissions) {
    await client.query(
      'INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1, $2, $3)',
      [tenantId, siteManagerRole, permission],
    );
  }
  await audit('role.created', 'role', siteManagerRole);

  const referenceRole = async (key: string) =>
    (await client.query<{ id: string }>('SELECT id FROM roles WHERE reference_key = $1', [key]))
      .rows[0]?.id ?? '';
  const assign = async (userId: string, roleId: string, siteId?: string) => {
    await client.query(
      siteId
        ? `INSERT INTO role_assignments (id, tenant_id, user_id, role_id, scope_type, site_id, scope_key)
           VALUES ($1, $2, $3, $4, 'SITE', $5, $6)`
        : 'INSERT INTO role_assignments (id, tenant_id, user_id, role_id) VALUES ($1, $2, $3, $4)',
      siteId
        ? [uuidv7(), tenantId, userId, roleId, siteId, siteId]
        : [uuidv7(), tenantId, userId, roleId],
    );
    await audit('role.assigned', 'user', userId);
  };
  await assign(siteManager.id, siteManagerRole, siteIds.S1);
  await assign(qhseManager.id, await referenceRole('qhse-manager'));
  await assign(auditor.id, await referenceRole('auditor'));

  // Documents, without versions: the seed does not write to the file storage.
  for (const document of DOCUMENTS) {
    const number = await drawNumber(
      `document.${document.type}`,
      DOCUMENT_NUMBER_DEFAULTS[document.type],
    );
    const id = uuidv7();
    await client.query(
      `INSERT INTO documents (id, tenant_id, number, type, title, company_id, site_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        number,
        document.type,
        document.title,
        companyIds[document.company],
        document.site ? siteIds[document.site] : null,
        administrator.id,
      ],
    );
    await audit('document.created', 'document', id);
    // Distribution only: without a version (no file in the seed), nobody has anything to
    // read yet; the reading is asked once a version is published.
    for (const key of document.recipients ?? []) {
      const userId = { siteManager, qhseManager }[key].id;
      await client.query(
        `INSERT INTO document_recipients (id, tenant_id, document_id, user_id, added_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [uuidv7(), tenantId, id, userId, administrator.id],
      );
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
         VALUES ($1, $2, 'SYSTEM', 'document.recipient_added', 'document', $3, $4)`,
        [uuidv7(), tenantId, id, JSON.stringify({ via: 'demo-seed', userId })],
      );
    }
  }

  const classificationIds = new Map<string, string>();
  for (const value of CLASSIFICATION) {
    const id = uuidv7();
    classificationIds.set(value.code, id);
    await client.query(
      `INSERT INTO incident_classification_values
         (id, tenant_id, kind, code, labels, rank, site_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        value.kind,
        value.code,
        JSON.stringify(value.labels),
        value.rank,
        value.site ? siteIds[value.site] : null,
        administrator.id,
      ],
    );
    await audit('incident_classification.value_created', 'incident_classification_value', id);
  }

  const reporters = { siteManager, qhseManager };
  const incidentRefs: { id: string; number: string; site: DemoSite['key'] }[] = [];
  for (const incident of INCIDENTS) {
    const id = uuidv7();
    const number = await drawNumber('incident', INCIDENT_NUMBER_DEFAULTS);
    const submittedAt = new Date(Date.parse(incident.occurredAt) + 2 * 3600_000).toISOString();
    await client.query(
      `INSERT INTO incidents
         (id, tenant_id, number, status, site_id, occurred_at, event_type_id, severity_id,
          title, description, location_detail, reported_by, submitted_at)
       VALUES ($1, $2, $3, 'SUBMITTED', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        tenantId,
        number,
        siteIds[incident.site],
        incident.occurredAt,
        classificationIds.get(incident.eventType),
        classificationIds.get(incident.severity),
        incident.title,
        incident.description,
        incident.locationDetail,
        reporters[incident.reporter].id,
        submittedAt,
      ],
    );
    await audit('incident.created', 'incident', id);
    await audit('incident.submitted', 'incident', id, ['DRAFT', 'SUBMITTED']);
    incidentRefs.push({ id, number, site: incident.site });
  }

  const source = incidentRefs[CAPA_ACTION.incident];
  const capaSite = SITES.find((site) => site.key === source?.site);
  if (!source || !capaSite) throw new Error('The demonstration action has no incident');
  const today = new Date(`${todayIn(capaSite.timeZone, new Date())}T00:00:00Z`);
  const dueDate = new Date(today.getTime() + CAPA_ACTION.dueInDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const capaId = uuidv7();
  await client.query(
    `INSERT INTO capa_actions
       (id, tenant_id, number, type, priority, title, description, site_id, owner_id, due_date,
        source_type, source_id, source_reference, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'INCIDENT', $11, $12, $13)`,
    [
      capaId,
      tenantId,
      await drawNumber('capa', CAPA_NUMBER_DEFAULTS),
      CAPA_ACTION.type,
      CAPA_ACTION.priority,
      CAPA_ACTION.title,
      CAPA_ACTION.description,
      siteIds[source.site],
      siteManager.id,
      dueDate,
      source.id,
      source.number,
      qhseManager.id,
    ],
  );
  await audit('capa.created', 'capa', capaId);

  // The tenant's matrix, written as a draft and then published, as the API does.
  const matrixId = uuidv7();
  const matrixVersionId = uuidv7();
  await client.query(
    `INSERT INTO risk_matrices (id, tenant_id, site_id, created_by) VALUES ($1, $2, NULL, $3)`,
    [matrixId, tenantId, qhseManager.id],
  );
  await client.query(
    `INSERT INTO risk_matrix_versions (id, tenant_id, matrix_id, number, status, definition, created_by)
     VALUES ($1, $2, $3, 1, 'DRAFT', $4, $5)`,
    [matrixVersionId, tenantId, matrixId, JSON.stringify(RISK_MATRIX), qhseManager.id],
  );
  await client.query(
    `UPDATE risk_matrix_versions
        SET status = 'PUBLISHED', published_by = $2, published_at = now(), version = version + 1
      WHERE id = $1`,
    [matrixVersionId, qhseManager.id],
  );
  const matrixMetadata = JSON.stringify({
    via: 'demo-seed',
    versionId: matrixVersionId,
    versionNumber: 1,
  });
  for (const [action, transition] of [
    ['risk_matrix.created', null],
    ['risk_matrix.version_published', ['DRAFT', 'PUBLISHED']],
  ] as const) {
    await client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
       VALUES ($1, $2, 'SYSTEM', $3, 'risk_matrix', $4, $5, $6, $7)`,
      [
        uuidv7(),
        tenantId,
        action,
        matrixId,
        transition?.[0] ?? null,
        transition?.[1] ?? null,
        matrixMetadata,
      ],
    );
  }

  // The register: each risk recorded, then assessed and validated on the published matrix.
  for (const risk of RISKS) {
    const riskId = uuidv7();
    const assessmentId = uuidv7();
    const levels = assessRisk(RISK_MATRIX, risk.initial, risk.residual);
    await client.query(
      `INSERT INTO risks (id, tenant_id, number, site_id, activity, hazard, consequences, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        riskId,
        tenantId,
        await drawNumber('risk', RISK_NUMBER_DEFAULTS),
        siteIds[risk.site],
        risk.activity,
        risk.hazard,
        risk.consequences,
        qhseManager.id,
      ],
    );
    await client.query(
      `INSERT INTO risk_assessments
         (id, tenant_id, risk_id, number, initial_likelihood, initial_severity,
          residual_likelihood, residual_severity, initial_level, residual_level, measures,
          matrix_version_id, created_by)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        assessmentId,
        tenantId,
        riskId,
        risk.initial.likelihood,
        risk.initial.severity,
        risk.residual.likelihood,
        risk.residual.severity,
        levels.initial?.code ?? null,
        levels.residual?.code ?? null,
        JSON.stringify(risk.measures),
        matrixVersionId,
        qhseManager.id,
      ],
    );
    await client.query(
      `UPDATE risk_assessments
          SET status = 'VALIDATED', validated_by = $2, validated_at = now(), version = version + 1
        WHERE id = $1`,
      [assessmentId, qhseManager.id],
    );
    for (const [action, transition, metadata] of [
      ['risk.created', null, { via: 'demo-seed' }],
      [
        'risk.assessment_created',
        null,
        { via: 'demo-seed', assessmentId, assessmentNumber: 1, copiedFrom: null },
      ],
      [
        'risk.assessment_validated',
        ['DRAFT', 'VALIDATED'],
        {
          via: 'demo-seed',
          assessmentId,
          assessmentNumber: 1,
          matrixVersionId,
          initialLevel: levels.initial?.code ?? null,
          residualLevel: levels.residual?.code ?? null,
        },
      ],
    ] as const) {
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
         VALUES ($1, $2, 'SYSTEM', $3, 'risk', $4, $5, $6, $7)`,
        [
          uuidv7(),
          tenantId,
          action,
          riskId,
          transition?.[0] ?? null,
          transition?.[1] ?? null,
          JSON.stringify(metadata),
        ],
      );
    }
  }

  // A checklist template of the tenant, written as a draft and then published.
  const checklistId = uuidv7();
  const checklistVersionId = uuidv7();
  const checklistNumber = await drawNumber('checklist', CHECKLIST_NUMBER_DEFAULTS);
  await client.query(
    `INSERT INTO checklist_templates (id, tenant_id, number, site_id, title, created_by)
     VALUES ($1, $2, $3, NULL, $4, $5)`,
    [checklistId, tenantId, checklistNumber, JSON.stringify(CHECKLIST_TITLE), qhseManager.id],
  );
  await client.query(
    `INSERT INTO checklist_template_versions
       (id, tenant_id, template_id, number, definition, created_by)
     VALUES ($1, $2, $3, 1, $4, $5)`,
    [checklistVersionId, tenantId, checklistId, JSON.stringify(CHECKLIST), qhseManager.id],
  );
  await client.query(
    `UPDATE checklist_template_versions
        SET status = 'PUBLISHED', published_by = $2, published_at = now(), version = version + 1
      WHERE id = $1`,
    [checklistVersionId, qhseManager.id],
  );
  for (const [action, transition, metadata] of [
    [
      'checklist.created',
      null,
      {
        via: 'demo-seed',
        number: checklistNumber,
        siteId: null,
        versionId: checklistVersionId,
        versionNumber: 1,
      },
    ],
    [
      'checklist.version_published',
      ['DRAFT', 'PUBLISHED'],
      { via: 'demo-seed', versionId: checklistVersionId, versionNumber: 1 },
    ],
  ] as const) {
    await client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
       VALUES ($1, $2, 'SYSTEM', $3, 'checklist', $4, $5, $6, $7)`,
      [
        uuidv7(),
        tenantId,
        action,
        checklistId,
        transition?.[0] ?? null,
        transition?.[1] ?? null,
        JSON.stringify(metadata),
      ],
    );
  }

  // Inspections, planned as the API does; the one under way is started and partly answered.
  for (const planned of INSPECTIONS) {
    const site = SITES.find((candidate) => candidate.key === planned.site);
    if (!site) throw new Error('A demonstration inspection has no site');
    const day = new Date(`${todayIn(site.timeZone, new Date())}T00:00:00Z`);
    const plannedDate = new Date(day.getTime() + planned.inDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const inspectionId = uuidv7();
    const number = await drawNumber('inspection', INSPECTION_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO inspections
         (id, tenant_id, number, site_id, template_id, inspector_id, planned_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        inspectionId,
        tenantId,
        number,
        siteIds[site.key],
        checklistId,
        qhseManager.id,
        plannedDate,
        qhseManager.id,
      ],
    );
    const events: [string, [string, string] | null, Record<string, string | number | null>][] = [
      [
        'inspection.created',
        null,
        {
          via: 'demo-seed',
          number,
          siteId: siteIds[site.key] ?? null,
          templateId: checklistId,
          templateNumber: checklistNumber,
          inspectorId: qhseManager.id,
          plannedDate,
        },
      ],
    ];
    if (planned.answers.length > 0) {
      await client.query(
        `UPDATE inspections
            SET status = 'IN_PROGRESS', checklist_version_id = $2, started_at = now(),
                updated_at = now(), version = version + 1
          WHERE id = $1`,
        [inspectionId, checklistVersionId],
      );
      events.push([
        'inspection.started',
        ['PLANNED', 'IN_PROGRESS'],
        { via: 'demo-seed', action: 'start', number, siteId: siteIds[site.key] ?? null },
      ]);
      for (const answer of planned.answers) {
        const point = CHECKLIST.sections.flatMap((section) => section.points)[answer.point - 1];
        if (!point) throw new Error('A demonstration answer has no point');
        await client.query(
          `INSERT INTO inspection_answers
             (id, tenant_id, inspection_id, point_id, answer, comment, answered_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            uuidv7(),
            tenantId,
            inspectionId,
            point.id,
            JSON.stringify({ type: 'CONFORMITY', value: answer.value }),
            answer.comment,
            qhseManager.id,
          ],
        );
        events.push([
          'inspection.answer_saved',
          null,
          { via: 'demo-seed', number, pointId: point.id, type: 'CONFORMITY', version: 1 },
        ]);
      }
    }
    for (const [action, transition, metadata] of events) {
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
         VALUES ($1, $2, 'SYSTEM', $3, 'inspection', $4, $5, $6, $7)`,
        [
          uuidv7(),
          tenantId,
          action,
          inspectionId,
          transition?.[0] ?? null,
          transition?.[1] ?? null,
          JSON.stringify(metadata),
        ],
      );
    }
  }

  // Audits, planned as the API does; the past one carried out by its lead up to completion.
  let auditFindings = 0;
  let majorFinding: { id: string; reference: string } | null = null;
  for (const planned of AUDITS) {
    const site = SITES.find((candidate) => candidate.key === planned.site);
    const siteId = siteIds[planned.site];
    if (!site || !siteId) throw new Error('A demonstration audit has no site');
    const day = new Date(`${todayIn(site.timeZone, new Date())}T00:00:00Z`);
    const plannedDate = new Date(day.getTime() + planned.inDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const auditId = uuidv7();
    const number = await drawNumber('audit', AUDIT_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO audits
         (id, tenant_id, number, site_id, template_id, title, scope, planned_date,
          lead_auditor_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        auditId,
        tenantId,
        number,
        siteId,
        checklistId,
        planned.title,
        planned.scope,
        plannedDate,
        qhseManager.id,
      ],
    );
    const events: [string, [string, string] | null, Record<string, string | number | null>][] = [
      [
        'audit.created',
        null,
        { via: 'demo-seed', number, siteId, templateId: checklistId, plannedDate },
      ],
    ];
    if (planned.conclusion !== null) {
      await client.query(
        `UPDATE audits
            SET status = 'IN_PROGRESS', checklist_version_id = $2, started_at = now(),
                updated_at = now(), version = version + 1
          WHERE id = $1`,
        [auditId, checklistVersionId],
      );
      events.push([
        'audit.started',
        ['PLANNED', 'IN_PROGRESS'],
        { via: 'demo-seed', action: 'start', number, siteId },
      ]);
      const points = CHECKLIST.sections.flatMap((section) => section.points);
      for (const [index, found] of planned.findings.entries()) {
        const point = found.point === null ? null : points[found.point - 1];
        if (point === undefined) throw new Error('A demonstration finding has no point');
        const findingId = uuidv7();
        const rank = index + 1;
        await client.query(
          `INSERT INTO audit_findings
             (id, tenant_id, audit_id, rank, classification, point_id, description, requirement,
              created_by)
           VALUES ($1, $2, $3, $4, $5::audit_finding_class, $6, $7, $8, $9)`,
          [
            findingId,
            tenantId,
            auditId,
            rank,
            found.classification,
            point?.id ?? null,
            found.description,
            found.requirement,
            qhseManager.id,
          ],
        );
        events.push([
          'audit.finding_recorded',
          null,
          {
            via: 'demo-seed',
            findingId,
            reference: `${number}-${String(rank)}`,
            classification: found.classification,
          },
        ]);
        auditFindings += 1;
        if (found.classification === 'MAJOR_NONCONFORMITY') {
          majorFinding = { id: findingId, reference: `${number}-${String(rank)}` };
        }
      }
      await client.query(
        `UPDATE audits SET conclusion = $2, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [auditId, planned.conclusion],
      );
      events.push(['audit.conclusion_saved', null, { via: 'demo-seed', number }]);
      await client.query(
        `UPDATE audits
            SET status = 'COMPLETED', completed_at = now(), updated_at = now(),
                version = version + 1
          WHERE id = $1`,
        [auditId],
      );
      events.push([
        'audit.completed',
        ['IN_PROGRESS', 'COMPLETED'],
        { via: 'demo-seed', action: 'complete', number, siteId },
      ]);
    }
    for (const [action, transition, metadata] of events) {
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, from_status, to_status, metadata)
         VALUES ($1, $2, 'SYSTEM', $3, 'audit', $4, $5, $6, $7)`,
        [
          uuidv7(),
          tenantId,
          action,
          auditId,
          transition?.[0] ?? null,
          transition?.[1] ?? null,
          JSON.stringify(metadata),
        ],
      );
    }
  }

  // Compliance register: the framework published as the API does, applied to S1, assessed.
  const frameworkId = uuidv7();
  const frameworkVersionId = uuidv7();
  const requirements = COMPLIANCE_FRAMEWORK.requirements.map((requirement) => ({
    id: uuidv7(),
    ...requirement,
  }));
  await client.query(
    `INSERT INTO compliance_frameworks (id, tenant_id, code, kind, title, created_by)
     VALUES ($1, $2, $3, 'INTERNAL', $4, $5)`,
    [frameworkId, tenantId, COMPLIANCE_FRAMEWORK.code, COMPLIANCE_FRAMEWORK.title, qhseManager.id],
  );
  await client.query(
    `INSERT INTO compliance_framework_versions
       (id, tenant_id, framework_id, number, label, definition, created_by)
     VALUES ($1, $2, $3, 1, $4, $5, $6)`,
    [
      frameworkVersionId,
      tenantId,
      frameworkId,
      COMPLIANCE_FRAMEWORK.label,
      JSON.stringify({ requirements }),
      qhseManager.id,
    ],
  );
  await client.query(
    `UPDATE compliance_framework_versions
        SET status = 'PUBLISHED', published_at = now(), published_by = $2,
            updated_at = now(), version = version + 1
      WHERE id = $1`,
    [frameworkVersionId, qhseManager.id],
  );
  const complianceSite = SITES.find((candidate) => candidate.key === 'S1');
  const complianceSiteId = siteIds.S1;
  if (!complianceSite || !complianceSiteId) throw new Error('The compliance register has no site');
  const applicationId = uuidv7();
  await client.query(
    `INSERT INTO compliance_site_frameworks
       (id, tenant_id, site_id, framework_id, applied_by, applied_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [applicationId, tenantId, complianceSiteId, frameworkId, qhseManager.id],
  );
  const complianceEvents: [string, string, string, Record<string, string | number | null>][] = [
    [
      'compliance.framework_created',
      'compliance_framework',
      frameworkId,
      { via: 'demo-seed', code: COMPLIANCE_FRAMEWORK.code, versionNumber: 1 },
    ],
    [
      'compliance.version_published',
      'compliance_framework',
      frameworkId,
      { via: 'demo-seed', action: 'publish', versionId: frameworkVersionId, versionNumber: 1 },
    ],
    [
      'compliance.framework_applied',
      'compliance_register',
      complianceSiteId,
      { via: 'demo-seed', frameworkId, code: COMPLIANCE_FRAMEWORK.code, applicationId },
    ],
  ];
  const complianceToday = new Date(`${todayIn(complianceSite.timeZone, new Date())}T00:00:00Z`);
  for (const assessed of COMPLIANCE_FRAMEWORK.assessments) {
    const requirement = requirements.find((candidate) => candidate.clause === assessed.clause);
    if (!requirement) throw new Error('A demonstration assessment has no requirement');
    const link = assessed.finding ? majorFinding : null;
    const assessmentId = uuidv7();
    await client.query(
      `INSERT INTO compliance_assessments
         (id, tenant_id, site_id, framework_id, version_id, requirement_id, clause, status,
          assessed_on, evidence, audit_finding_id, audit_finding_reference, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::compliance_status, $9, $10, $11, $12, $13)`,
      [
        assessmentId,
        tenantId,
        complianceSiteId,
        frameworkId,
        frameworkVersionId,
        requirement.id,
        requirement.clause,
        assessed.status,
        new Date(complianceToday.getTime() - assessed.daysAgo * 86_400_000)
          .toISOString()
          .slice(0, 10),
        assessed.evidence,
        link?.id ?? null,
        link?.reference ?? null,
        qhseManager.id,
      ],
    );
    complianceEvents.push([
      'compliance.assessed',
      'compliance_register',
      complianceSiteId,
      {
        via: 'demo-seed',
        assessmentId,
        frameworkId,
        requirementId: requirement.id,
        clause: requirement.clause,
        versionNumber: 1,
        status: assessed.status,
      },
    ]);
  }
  for (const [action, resourceType, resourceId, metadata] of complianceEvents) {
    await client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'SYSTEM', $3, $4, $5, $6)`,
      [uuidv7(), tenantId, action, resourceType, resourceId, JSON.stringify(metadata)],
    );
  }

  // Worked hours, entered and validated by the QHSE manager, traced like the API does.
  let workedHours = 0;
  for (const month of WORKED_HOURS) {
    const site = SITES.find((candidate) => candidate.key === month.site);
    const siteId = siteIds[month.site];
    if (!site || !siteId) throw new Error('A demonstration month has no site');
    const period = periodBefore(currentPeriod(site.timeZone, new Date()), month.monthsBack);
    const trace = (action: string, type: string, id: string, metadata: object) =>
      client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
         VALUES ($1, $2, 'SYSTEM', $3, $4, $5, $6)`,
        [uuidv7(), tenantId, action, type, id, JSON.stringify({ via: 'demo-seed', ...metadata })],
      );
    for (const [category, hours] of Object.entries(month.hours)) {
      const id = uuidv7();
      await client.query(
        `INSERT INTO worked_hours
           (id, tenant_id, site_id, period, category, hours, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5::worked_hours_category, $6, $7, $7)`,
        [id, tenantId, siteId, period, category, hours, qhseManager.id],
      );
      await trace('worked_hours.recorded', 'worked_hours', id, {
        siteId,
        period,
        category,
        hours,
        previousHours: null,
      });
      workedHours += 1;
    }
    if (month.validated) {
      const id = uuidv7();
      await client.query(
        `INSERT INTO worked_hours_periods (id, tenant_id, site_id, period, validated_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, tenantId, siteId, period, qhseManager.id],
      );
      await trace('worked_hours.period_validated', 'worked_hours_period', id, { siteId, period });
    }
  }

  // Indicator definitions, candidates to validate, traced like the API does.
  const kpiFrom = `${periodBefore(currentPeriod('Africa/Brazzaville', new Date()), 12).slice(0, 4)}-01`;
  for (const definition of KPI_DEFINITIONS) {
    const id = uuidv7();
    const versionId = uuidv7();
    await client.query(
      `INSERT INTO kpi_definitions (id, tenant_id, code, created_by) VALUES ($1, $2, $3, $4)`,
      [id, tenantId, definition.code, qhseManager.id],
    );
    await client.query(
      `INSERT INTO kpi_definition_versions
         (id, tenant_id, definition_id, number, effective_from, content, created_by)
       VALUES ($1, $2, $3, 1, $4, $5, $6)`,
      [
        versionId,
        tenantId,
        id,
        kpiFrom,
        JSON.stringify(kpiDefinitionContentSchema.parse(definition.content)),
        qhseManager.id,
      ],
    );
    await client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'SYSTEM', 'kpi.definition_created', 'kpi_definition', $3, $4)`,
      [
        uuidv7(),
        tenantId,
        id,
        JSON.stringify({
          via: 'demo-seed',
          code: definition.code,
          versionId,
          versionNumber: 1,
          effectiveFrom: kpiFrom,
        }),
      ],
    );
  }

  // The register of people, numbered and traced like the API does.
  const personIds: string[] = [];
  for (const person of PEOPLE) {
    const id = uuidv7();
    personIds.push(id);
    const site = SITES.find((candidate) => candidate.key === person.site);
    if (!site) throw new Error(`Unknown demo site ${person.site}`);
    const number = await drawNumber('person', PERSON_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO people
         (id, tenant_id, number, last_name, first_name, employee_number, site_id, employer_id,
          user_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        number,
        person.lastName,
        person.firstName,
        person.employeeNumber,
        siteIds[person.site],
        companyIds[site.company],
        person.linkSiteManager ? siteManager.id : null,
        qhseManager.id,
      ],
    );
    await client.query(
      `INSERT INTO audit_events
         (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'SYSTEM', 'person.created', 'person', $3, $4)`,
      [
        uuidv7(),
        tenantId,
        id,
        JSON.stringify({
          via: 'demo-seed',
          number,
          siteId: siteIds[person.site],
          employerId: companyIds[site.company],
          accountLinked: person.linkSiteManager === true,
        }),
      ],
    );
  }

  // Qualification types, qualifications and fitness (P3-02), traced like the API does.
  const typeIds = new Map<string, string>();
  for (const type of QUALIFICATION_TYPES) {
    const id = uuidv7();
    typeIds.set(type.code, id);
    await client.query(
      `INSERT INTO qualification_types
         (id, tenant_id, code, labels, default_validity_months, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        type.code,
        JSON.stringify({
          fr: `${DEMO_LABEL} ${type.fr} (à valider)`,
          en: `DEMO ${type.en} (to be validated)`,
        }),
        type.months,
        qhseManager.id,
      ],
    );
    await audit('qualification_type.created', 'qualification_type', id);
  }
  const personDay = (index: number) => {
    const person = PEOPLE[index];
    const site = SITES.find((candidate) => candidate.key === person?.site);
    const id = personIds[index];
    if (!site || !id) throw new Error(`Unknown demo person ${String(index)}`);
    return { id, today: todayIn(site.timeZone, new Date()) };
  };
  for (const grant of QUALIFICATIONS) {
    const { id: personId, today } = personDay(grant.person);
    const type = QUALIFICATION_TYPES.find((candidate) => candidate.code === grant.type);
    const typeId = typeIds.get(grant.type);
    if (!type || !typeId) throw new Error(`Unknown demo qualification type ${grant.type}`);
    const obtainedOn = addMonths(today, -grant.obtainedMonthsAgo);
    const id = uuidv7();
    await client.query(
      `INSERT INTO qualifications
         (id, tenant_id, person_id, type_id, obtained_on, expires_on, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        personId,
        typeId,
        obtainedOn,
        type.months === null ? null : addMonths(obtainedOn, type.months),
        qhseManager.id,
      ],
    );
    await audit('qualification.granted', 'qualification', id);
  }
  for (const record of FITNESS) {
    const { id: personId, today } = personDay(record.person);
    const assessedOn = addMonths(today, -record.assessedMonthsAgo);
    const id = uuidv7();
    await client.query(
      `INSERT INTO person_fitness
         (id, tenant_id, person_id, status, assessed_on, valid_until, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        personId,
        record.status,
        assessedOn,
        record.validMonths === null ? null : addMonths(assessedOn, record.validMonths),
        administrator.id,
      ],
    );
    // The record is named, never its status (D-14).
    await audit('fitness.recorded', 'person', personId);
  }

  // Training catalogue and a planned session (P3-03), traced like the API does.
  const courseIds = new Map<string, string>();
  for (const course of TRAINING_COURSES) {
    const id = uuidv7();
    courseIds.set(course.code, id);
    await client.query(
      `INSERT INTO training_courses
         (id, tenant_id, code, labels, qualification_type_id, validity_months, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        course.code,
        JSON.stringify({ fr: `${DEMO_LABEL} ${course.fr}`, en: `DEMO ${course.en}` }),
        course.type === null ? null : (typeIds.get(course.type) ?? null),
        course.months,
        qhseManager.id,
      ],
    );
    await audit('training_course.created', 'training_course', id);
  }
  {
    const site = SITES.find((candidate) => candidate.key === TRAINING_SESSION.site);
    const courseId = courseIds.get(TRAINING_SESSION.course);
    if (!site || !courseId) throw new Error('The demonstration training session is incomplete');
    const day = new Date(`${todayIn(site.timeZone, new Date())}T00:00:00Z`).getTime();
    const dayAfter = (count: number) =>
      new Date(day + count * 86_400_000).toISOString().slice(0, 10);
    const sessionId = uuidv7();
    const number = await drawNumber('training_session', TRAINING_SESSION_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO training_sessions
         (id, tenant_id, number, course_id, site_id, starts_on, ends_on, trainer, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        sessionId,
        tenantId,
        number,
        courseId,
        siteIds[TRAINING_SESSION.site],
        dayAfter(TRAINING_SESSION.inDays),
        dayAfter(TRAINING_SESSION.inDays + TRAINING_SESSION.days - 1),
        TRAINING_SESSION.trainer,
        qhseManager.id,
      ],
    );
    await audit('training_session.created', 'training_session', sessionId);
    for (const index of TRAINING_SESSION.participants) {
      const personId = personIds[index];
      if (!personId) throw new Error(`Unknown demo person ${String(index)}`);
      const participantId = uuidv7();
      await client.query(
        `INSERT INTO training_participants (id, tenant_id, session_id, person_id, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [participantId, tenantId, sessionId, personId, qhseManager.id],
      );
      await audit('training_session.participant_added', 'training_session', sessionId);
    }
  }

  // The task analysis: a draft, submitted by its author, validated by someone else.
  const analysisId = uuidv7();
  {
    const number = await drawNumber('task_analysis', TASK_ANALYSIS_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO task_analyses (id, tenant_id, number, site_id, title, team, content, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        analysisId,
        tenantId,
        number,
        siteIds[TASK_ANALYSIS.site],
        TASK_ANALYSIS.title,
        TASK_ANALYSIS.team,
        JSON.stringify(taskAnalysisContent()),
        siteManager.id,
      ],
    );
    await audit('task_analysis.created', 'task_analysis', analysisId);
    await client.query(
      `UPDATE task_analyses
          SET status = 'SUBMITTED', matrix_version_id = $2, submitted_at = now(),
              submitted_by = $3, version = version + 1
        WHERE id = $1`,
      [analysisId, matrixVersionId, siteManager.id],
    );
    await audit('task_analysis.submitted', 'task_analysis', analysisId, ['DRAFT', 'SUBMITTED']);
    await client.query(
      `UPDATE task_analyses
          SET status = 'VALIDATED', validated_at = now(), validated_by = $2, version = version + 1
        WHERE id = $1`,
      [analysisId, qhseManager.id],
    );
    await audit('task_analysis.validated', 'task_analysis', analysisId, ['SUBMITTED', 'VALIDATED']);
  }

  // PPE catalogue and issues (P3-11), traced like the API does.
  const ppeItemIds = new Map<string, string>();
  for (const ppeItem of PPE_ITEMS) {
    const id = uuidv7();
    ppeItemIds.set(ppeItem.code, id);
    await client.query(
      `INSERT INTO ppe_items (id, tenant_id, code, labels, lifespan_months, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        ppeItem.code,
        JSON.stringify({ fr: `${DEMO_LABEL} ${ppeItem.fr}`, en: `DEMO ${ppeItem.en}` }),
        ppeItem.months,
        qhseManager.id,
      ],
    );
    await audit('ppe_item.created', 'ppe_item', id);
  }
  for (const grant of PPE_ISSUES) {
    const { id: personId, today } = personDay(grant.person);
    const ppeItem = PPE_ITEMS.find((candidate) => candidate.code === grant.item);
    const itemId = ppeItemIds.get(grant.item);
    const person = PEOPLE[grant.person];
    if (!ppeItem || !itemId || !person) throw new Error(`Unknown demo PPE ${grant.item}`);
    const issuedOn = addMonths(today, -grant.issuedMonthsAgo);
    const id = uuidv7();
    const number = await drawNumber('ppe_issue', PPE_ISSUE_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO ppe_issues
         (id, tenant_id, number, person_id, item_id, site_id, size, issued_on, due_on, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        number,
        personId,
        itemId,
        siteIds[person.site],
        grant.size,
        issuedOn,
        ppeDueOn(issuedOn, ppeItem.months),
        siteManager.id,
      ],
    );
    await audit('ppe_issue.created', 'ppe_issue', id);
    if (grant.returnedMonthsAgo !== undefined) {
      await client.query(
        `UPDATE ppe_issues
            SET status = 'RETURNED', returned_on = $2, closed_at = now(), closed_by = $3,
                version = version + 1
          WHERE id = $1`,
        [id, addMonths(today, -grant.returnedMonthsAgo), siteManager.id],
      );
      await audit('ppe_issue.returned', 'ppe_issue', id, ['ISSUED', 'RETURNED']);
    }
  }

  // Equipment (P4-01) on S1, traced like the API does.
  const equipmentCategoryIds = new Map<string, string>();
  for (const category of EQUIPMENT_CATEGORIES) {
    const id = uuidv7();
    equipmentCategoryIds.set(category.code, id);
    await client.query(
      `INSERT INTO equipment_categories (id, tenant_id, code, labels, measuring_instrument, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        category.code,
        JSON.stringify({ fr: `${DEMO_LABEL} ${category.fr}`, en: `DEMO ${category.en}` }),
        category.measuringInstrument,
        qhseManager.id,
      ],
    );
    await audit('equipment_category.created', 'equipment_category', id);
  }
  const equipmentIds = new Map<string, { id: string; number: string }>();
  for (const piece of EQUIPMENT) {
    const id = uuidv7();
    const number = await drawNumber('equipment', EQUIPMENT_NUMBER_DEFAULTS);
    equipmentIds.set(piece.category, { id, number });
    await client.query(
      `INSERT INTO equipment
         (id, tenant_id, number, site_id, category_id, name, criticality, location,
          serial_number, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        number,
        siteIds.S1,
        equipmentCategoryIds.get(piece.category),
        `${DEMO_LABEL} ${piece.name}`,
        piece.criticality,
        `${DEMO_LABEL} ${piece.location}`,
        piece.serialNumber,
        siteManager.id,
      ],
    );
    await audit('equipment.created', 'equipment', id);
    if (piece.outOfService) {
      const reason = `${DEMO_LABEL} ${piece.outOfService}`;
      await client.query(
        `UPDATE equipment
            SET status = 'OUT_OF_SERVICE', status_reason = $2, status_changed_at = now(),
                version = version + 1
          WHERE id = $1`,
        [id, reason],
      );
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, from_status,
            to_status, reason, metadata)
         VALUES ($1, $2, 'SYSTEM', 'equipment.taken_out_of_service', 'equipment', $3,
                 'IN_SERVICE', 'OUT_OF_SERVICE', $4, $5)`,
        [uuidv7(), tenantId, id, reason, VIA],
      );
    }
  }

  // Periodic checks (P4-02) of the equipment of S1, traced like the API does.
  const checkTypeIds = new Map<string, string>();
  for (const type of EQUIPMENT_CHECK_TYPES) {
    const id = uuidv7();
    checkTypeIds.set(type.code, id);
    await client.query(
      `INSERT INTO equipment_check_types
         (id, tenant_id, code, labels, kind, interval_months, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        type.code,
        JSON.stringify({ fr: `${DEMO_LABEL} ${type.fr}`, en: `DEMO ${type.en}` }),
        type.kind,
        type.months,
        qhseManager.id,
      ],
    );
    await audit('equipment_check_type.created', 'equipment_check_type', id);
  }
  const checkSiteZone = (
    await client.query<{ time_zone: string }>('SELECT time_zone FROM sites WHERE id = $1', [
      siteIds.S1,
    ])
  ).rows[0]?.time_zone;
  if (!checkSiteZone) throw new Error('The site of the equipment is missing');
  const checkToday = todayIn(checkSiteZone, new Date());
  const checkRanks = new Map<string, number>();
  for (const entry of EQUIPMENT_CHECKS) {
    const equipment = equipmentIds.get(entry.category);
    const type = EQUIPMENT_CHECK_TYPES.find((item) => item.code === entry.type);
    if (!equipment || !type) throw new Error(`Unknown check ${entry.category}/${entry.type}`);
    const planId = uuidv7();
    const firstDueOn = addMonths(checkToday, -entry.firstDueMonthsAgo);
    // next_due_on is computed again by the database from the checks in force.
    await client.query(
      `INSERT INTO equipment_check_plans
         (id, tenant_id, equipment_id, check_type_id, interval_months, mandatory,
          first_due_on, next_due_on, created_by)
       VALUES ($1, $2, $3, $4, $5, true, $6, $6, $7)`,
      [
        planId,
        tenantId,
        equipment.id,
        checkTypeIds.get(type.code),
        type.months,
        firstDueOn,
        siteManager.id,
      ],
    );
    await audit('equipment.check_plan_added', 'equipment', equipment.id);
    const rank = (checkRanks.get(equipment.id) ?? 0) + 1;
    checkRanks.set(equipment.id, rank);
    const performedOn = new Date(
      new Date(`${checkToday}T00:00:00Z`).getTime() - entry.performedDaysAgo * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    await client.query(
      `INSERT INTO equipment_checks
         (id, tenant_id, equipment_id, plan_id, rank, performed_on, performed_by, result,
          observations, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuidv7(),
        tenantId,
        equipment.id,
        planId,
        rank,
        performedOn,
        `${DEMO_LABEL} Organisme de contrôle`,
        entry.result,
        entry.observations ? `${DEMO_LABEL} ${entry.observations}` : null,
        siteManager.id,
      ],
    );
    await audit('equipment.check_recorded', 'equipment', equipment.id);
  }

  // Calibrations (P4-03) of the measuring instrument of S1, traced like the API does.
  const detector = equipmentIds.get('GAS_DETECTOR');
  if (!detector) throw new Error('The gas detector of the demonstration is missing');
  for (const [index, entry] of EQUIPMENT_CALIBRATIONS.entries()) {
    const performedOn = new Date(
      new Date(`${checkToday}T00:00:00Z`).getTime() - entry.performedDaysAgo * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    // Result and due day are computed again by the database from these values.
    await client.query(
      `INSERT INTO equipment_calibrations
         (id, tenant_id, equipment_id, rank, performed_on, performed_by, quantity, unit,
          range_min, range_max, tolerance, as_found_deviation, as_left_deviation, result,
          interval_months, due_on, observations, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'Concentration H2S', 'ppm', 0, 100, 2, $7, $8,
               'WITHIN_TOLERANCE', 6, $5, $9, $10)`,
      [
        uuidv7(),
        tenantId,
        detector.id,
        index + 1,
        performedOn,
        `${DEMO_LABEL} Laboratoire d’étalonnage`,
        entry.asFound,
        entry.asLeft,
        entry.observations ? `${DEMO_LABEL} ${entry.observations}` : null,
        siteManager.id,
      ],
    );
    await audit('equipment.calibration_recorded', 'equipment', detector.id);
  }

  // Waste types and lots (P4-05) on S1, traced like the API does.
  const wasteTypeIds = new Map<string, string>();
  for (const type of WASTE_TYPES) {
    const id = uuidv7();
    wasteTypeIds.set(type.code, id);
    await client.query(
      `INSERT INTO waste_types (id, tenant_id, code, labels, hazardous, unit, routes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        type.code,
        JSON.stringify({ fr: `${DEMO_LABEL} ${type.fr}`, en: `DEMO ${type.en}` }),
        type.hazardous,
        type.unit,
        JSON.stringify(
          type.routes.map((route) => ({
            code: route.code,
            labels: { fr: `${DEMO_LABEL} ${route.fr}`, en: `DEMO ${route.en}` },
          })),
        ),
        qhseManager.id,
      ],
    );
    await audit('waste_type.created', 'waste_type', id);
  }
  const wasteLotIds: string[] = [];
  for (const entry of WASTE_LOTS) {
    const id = uuidv7();
    wasteLotIds.push(id);
    const number = await drawNumber('waste_lot', WASTE_LOT_NUMBER_DEFAULTS);
    const producedOn = new Date(
      new Date(`${checkToday}T00:00:00Z`).getTime() - entry.producedDaysAgo * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    await client.query(
      `INSERT INTO waste_lots
         (id, tenant_id, number, site_id, type_id, quantity, produced_on, storage_location,
          created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        tenantId,
        number,
        siteIds.S1,
        wasteTypeIds.get(entry.type),
        entry.quantity,
        producedOn,
        `${DEMO_LABEL} ${entry.storage}`,
        siteManager.id,
      ],
    );
    await audit('waste_lot.created', 'waste_lot', id);
    if (entry.cancelled) {
      const reason = `${DEMO_LABEL} ${entry.cancelled}`;
      await client.query(
        `UPDATE waste_lots
            SET status = 'CANCELLED', status_reason = $2, status_changed_at = now(),
                version = version + 1
          WHERE id = $1`,
        [id, reason],
      );
      await client.query(
        `INSERT INTO audit_events
           (id, tenant_id, actor_type, action, resource_type, resource_id, from_status,
            to_status, reason, metadata)
         VALUES ($1, $2, 'SYSTEM', 'waste_lot.cancelled', 'waste_lot', $3,
                 'IN_STOCK', 'CANCELLED', $4, $5)`,
        [uuidv7(), tenantId, id, reason, VIA],
      );
    }
  }

  // Contractors (P3-12), created pending and then qualified, traced like the API does.
  const contractorIds: string[] = [];
  for (const contractor of CONTRACTORS) {
    const id = uuidv7();
    contractorIds.push(id);
    const number = await drawNumber('contractor', CONTRACTOR_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO contractors (id, tenant_id, number, name, activity, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, number, contractor.name, contractor.activity, qhseManager.id],
    );
    await audit('contractor.created', 'contractor', id);
    for (const document of contractor.documents) {
      await client.query(
        `INSERT INTO contractor_documents (id, tenant_id, contractor_id, title, required, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [uuidv7(), tenantId, id, document.title, document.required, qhseManager.id],
      );
      await audit('contractor.document_added', 'contractor', id);
    }
    if (contractor.status === 'PENDING') continue;
    await client.query(
      `UPDATE contractors
          SET status = 'QUALIFIED', qualified_on = $2, status_changed_at = now(),
              version = version + 1
        WHERE id = $1`,
      [id, todayIn('Africa/Brazzaville', new Date())],
    );
    await audit('contractor.qualified', 'contractor', id, ['PENDING', 'QUALIFIED']);
    if (contractor.status === 'SUSPENDED') {
      await client.query(
        `UPDATE contractors
            SET status = 'SUSPENDED', status_changed_at = now(), version = version + 1,
                status_reason = $2
          WHERE id = $1`,
        [id, `${DEMO_LABEL} Visite médicale des chauffeurs à renouveler`],
      );
      await audit('contractor.suspended', 'contractor', id, ['QUALIFIED', 'SUSPENDED']);
    }
  }
  const workerId = personIds[CONTRACTOR_WORKER];
  await client.query(`UPDATE people SET contractor_id = $2, version = version + 1 WHERE id = $1`, [
    workerId,
    contractorIds[0],
  ]);
  if (workerId) await audit('person.updated', 'person', workerId);
  {
    const site = SITES.find((candidate) => candidate.key === CONTRACTOR_HOURS.site);
    const siteId = siteIds[CONTRACTOR_HOURS.site];
    if (!site || !siteId) throw new Error('The contractors hours have no site');
    const period = periodBefore(
      currentPeriod(site.timeZone, new Date()),
      CONTRACTOR_HOURS.monthsBack,
    );
    for (const [index, contractor] of CONTRACTORS.entries()) {
      if (contractor.hours === undefined) continue;
      const id = uuidv7();
      await client.query(
        `INSERT INTO contractor_worked_hours
           (id, tenant_id, site_id, period, contractor_id, hours, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [id, tenantId, siteId, period, contractorIds[index], contractor.hours, qhseManager.id],
      );
      await audit('worked_hours.contractor_recorded', 'contractor_worked_hours', id);
    }
  }

  // A draft removal manifest (P4-06) with one lot in stock, traced like the API does.
  {
    const id = uuidv7();
    const lot = WASTE_LOTS[WASTE_MANIFEST.lot];
    const lotId = wasteLotIds[WASTE_MANIFEST.lot];
    const collectorId = contractorIds[WASTE_MANIFEST.collector];
    if (!lot || !lotId || !collectorId) throw new Error('The demo manifest has no lot');
    const number = await drawNumber('waste_manifest', WASTE_MANIFEST_NUMBER_DEFAULTS);
    await client.query(
      `INSERT INTO waste_manifests
         (id, tenant_id, number, site_id, type_id, collector_id, carrier, destination,
          planned_route_code, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        number,
        siteIds.S1,
        wasteTypeIds.get(lot.type),
        collectorId,
        `${DEMO_LABEL} ${WASTE_MANIFEST.carrier}`,
        `${DEMO_LABEL} ${WASTE_MANIFEST.destination}`,
        WASTE_MANIFEST.route,
        siteManager.id,
      ],
    );
    await audit('waste_manifest.created', 'waste_manifest', id);
    await client.query(
      `INSERT INTO waste_manifest_lots (id, tenant_id, manifest_id, lot_id, added_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [uuidv7(), tenantId, id, lotId, siteManager.id],
    );
    await audit('waste_manifest.lots_changed', 'waste_manifest', id);
  }

  // A contained spill (P4-07) of S1, linked to the incident of the site.
  {
    const id = uuidv7();
    const incident = incidentRefs.find((candidate) => candidate.site === 'S1');
    const occurredAt = new Date(Date.now() - SPILL.hoursAgo * 3600_000).toISOString();
    await client.query(
      `INSERT INTO spills
         (id, tenant_id, number, site_id, occurred_at, product, estimated_quantity, unit, media,
          location, description, incident_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        tenantId,
        await drawNumber('spill', SPILL_NUMBER_DEFAULTS),
        siteIds.S1,
        occurredAt,
        `${DEMO_LABEL} ${SPILL.product}`,
        SPILL.quantity,
        SPILL.unit,
        [...SPILL.media],
        `${DEMO_LABEL} ${SPILL.location}`,
        `${DEMO_LABEL} ${SPILL.description}`,
        incident?.id ?? null,
        siteManager.id,
      ],
    );
    await audit('spill.declared', 'spill', id);
    await client.query(
      `UPDATE spills
          SET containment_measures = $2, status = 'CONTAINED', status_changed_at = now(),
              version = version + 1
        WHERE id = $1`,
      [id, `${DEMO_LABEL} ${SPILL.containment}`],
    );
    await audit('spill.contained', 'spill', id, ['DECLARED', 'CONTAINED']);
  }

  // Emissions (P4-08) of S1: parameters, a point, a dated limit and readings.
  {
    const parameterIds = new Map<string, string>();
    for (const parameter of EMISSIONS.parameters) {
      const id = uuidv7();
      parameterIds.set(parameter.code, id);
      await client.query(
        `INSERT INTO emission_parameters (id, tenant_id, code, labels, unit, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          tenantId,
          parameter.code,
          JSON.stringify({ fr: `${DEMO_LABEL} ${parameter.fr}`, en: `DEMO ${parameter.en}` }),
          parameter.unit,
          siteManager.id,
        ],
      );
      await audit('emission_parameter.created', 'emission_parameter', id);
    }
    const parameterId = (code: string): string => {
      const id = parameterIds.get(code);
      if (!id) throw new Error(`Unknown demo emission parameter ${code}`);
      return id;
    };
    const pointId = uuidv7();
    await client.query(
      `INSERT INTO emission_points (id, tenant_id, site_id, code, name, kind, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        pointId,
        tenantId,
        siteIds.S1,
        EMISSIONS.point.code,
        `${DEMO_LABEL} ${EMISSIONS.point.name}`,
        EMISSIONS.point.kind,
        siteManager.id,
      ],
    );
    await audit('emission_point.created', 'emission_point', pointId);
    const dayAgo = (days: number): string =>
      new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    await client.query(
      `INSERT INTO emission_limits
         (id, tenant_id, point_id, parameter_id, effective_from, max_value, origin, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        uuidv7(),
        tenantId,
        pointId,
        parameterId(EMISSIONS.limit.parameter),
        dayAgo(EMISSIONS.limit.daysAgo),
        EMISSIONS.limit.maxValue,
        `${DEMO_LABEL} ${EMISSIONS.limit.origin}`,
        siteManager.id,
      ],
    );
    await audit('emission_point.limit_added', 'emission_point', pointId);
    for (const reading of EMISSIONS.readings) {
      const id = uuidv7();
      // The trigger takes the limit in force on the day and rewrites the result.
      await client.query(
        `INSERT INTO emission_readings
           (id, tenant_id, number, point_id, parameter_id, sampled_on, value, result, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'NO_LIMIT', $8)`,
        [
          id,
          tenantId,
          await drawNumber('emission_reading', EMISSION_READING_NUMBER_DEFAULTS),
          pointId,
          parameterId(reading.parameter),
          dayAgo(reading.daysAgo),
          reading.value,
          siteManager.id,
        ],
      );
      await audit('emission_point.reading_recorded', 'emission_point', pointId);
    }
  }

  // Consumptions (P4-09) of S1: invented items, two months, the oldest validated.
  {
    const s1 = SITES.find((candidate) => candidate.key === 'S1');
    if (!s1) throw new Error('The demonstration has no S1');
    const itemIds = new Map<string, string>();
    for (const item of CONSUMPTION_ITEMS) {
      const id = uuidv7();
      itemIds.set(item.code, id);
      await client.query(
        `INSERT INTO consumption_items (id, tenant_id, code, labels, unit, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          tenantId,
          item.code,
          JSON.stringify({ fr: `${DEMO_LABEL} ${item.fr}`, en: `DEMO ${item.en}` }),
          item.unit,
          qhseManager.id,
        ],
      );
      await audit('consumption_item.created', 'consumption_item', id);
    }
    for (const month of CONSUMPTIONS) {
      const period = periodBefore(currentPeriod(s1.timeZone, new Date()), month.monthsBack);
      for (const [code, quantity] of Object.entries(month.quantities)) {
        const id = uuidv7();
        await client.query(
          `INSERT INTO consumptions
             (id, tenant_id, site_id, period, item_id, quantity, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [id, tenantId, siteIds.S1, period, itemIds.get(code), quantity, qhseManager.id],
        );
        await audit('consumption.recorded', 'consumption', id);
      }
      if (month.validated) {
        const id = uuidv7();
        await client.query(
          `INSERT INTO consumption_periods (id, tenant_id, site_id, period, validated_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, tenantId, siteIds.S1, period, qhseManager.id],
        );
        await audit('consumption.period_validated', 'consumption_period', id);
      }
    }
  }

  // Permit types (P3-05), of the tenant, written as a draft and then published.
  const permitTypeIds = new Map<string, { id: string; versionId: string }>();
  for (const [index, permitType] of PERMIT_TYPES.entries()) {
    const qualificationTypeId = typeIds.get(permitType.qualification);
    if (!qualificationTypeId) throw new Error(`Unknown demo type ${permitType.qualification}`);
    const definition: PermitTypeDefinition = permitTypeDefinitionSchema.parse({
      maxDurationHours: permitType.hours,
      extensions: { maxCount: permitType.extensions, maxHours: 4 },
      approvals: {
        steps: [
          {
            id: `0193d000-0000-7000-8000-0000000003${String(index).padStart(2, '0')}`,
            permission: PERMISSIONS.PERMIT_APPROVE,
            count: permitType.approvers,
          },
        ],
        separationOfDuties: true,
      },
      qualificationTypeIds: [qualificationTypeId],
      taskAnalysisRequired: true,
      checklistTemplateId: permitType.checklist ? checklistId : null,
      lockoutRequired: permitType.lockout,
    });
    if (permitTypeGaps(definition).length > 0) throw new Error(`Demo ${permitType.code} has gaps`);
    const id = uuidv7();
    const versionId = uuidv7();
    await client.query(
      `INSERT INTO permit_types (id, tenant_id, code, site_id, title, created_by)
       VALUES ($1, $2, $3, NULL, $4, $5)`,
      [
        id,
        tenantId,
        permitType.code,
        JSON.stringify({
          fr: `${DEMO_LABEL} ${permitType.fr} (à valider)`,
          en: `DEMO ${permitType.en} (to be validated)`,
        }),
        qhseManager.id,
      ],
    );
    await client.query(
      `INSERT INTO permit_type_versions (id, tenant_id, type_id, number, definition, created_by)
       VALUES ($1, $2, $3, 1, $4, $5)`,
      [versionId, tenantId, id, JSON.stringify(definition), qhseManager.id],
    );
    await client.query(
      `UPDATE permit_type_versions
          SET status = 'PUBLISHED', published_by = $2, published_at = now(), version = version + 1
        WHERE id = $1`,
      [versionId, qhseManager.id],
    );
    await audit('permit_type.created', 'permit_type', id);
    await audit('permit_type.version_published', 'permit_type', id, ['DRAFT', 'PUBLISHED']);
    permitTypeIds.set(permitType.code, { id, versionId });
  }

  // Work permits (P3-06) on the site of the task analysis: a draft still incomplete, and a
  // hot work permit for tomorrow, submitted by the site manager, awaiting its approvals.
  {
    const hotWork = permitTypeIds.get('HOT_WORK');
    const site = SITES.find((candidate) => candidate.key === TASK_ANALYSIS.site);
    const people = personIds.filter((_, index) => PEOPLE[index]?.site === TASK_ANALYSIS.site);
    const [responsible, ...workers] = people;
    if (!hotWork || !site || !responsible || workers.length === 0) {
      throw new Error('The demonstration permits are incomplete');
    }
    const today = new Date(`${todayIn(site.timeZone, new Date())}T00:00:00Z`).getTime();
    const tomorrow = new Date(today + 86_400_000).toISOString().slice(0, 10);
    const at = (time: string) => zonedLocalToUtc(`${tomorrow}T${time}`, site.timeZone);
    const startsAt = at('08:00');
    const endsAt = at('16:00');
    if (!startsAt || !endsAt) throw new Error('The demonstration permit period is invalid');

    // Its work zones (P3-08): once a site has some, a permit is submitted with its zone.
    const zoneIds = new Map<string, string>();
    for (const zone of PERMIT_ZONES) {
      const zoneId = uuidv7();
      await client.query(
        `INSERT INTO permit_zones (id, tenant_id, site_id, code, name, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [zoneId, tenantId, siteIds[TASK_ANALYSIS.site], zone.code, zone.name, qhseManager.id],
      );
      await audit('permit_zone.created', 'permit_zone', zoneId);
      zoneIds.set(zone.code, zoneId);
    }

    const draftId = uuidv7();
    await client.query(
      `INSERT INTO permits (id, tenant_id, number, site_id, type_id, location, zone_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        draftId,
        tenantId,
        await drawNumber('permit', PERMIT_NUMBER_DEFAULTS),
        siteIds[TASK_ANALYSIS.site],
        hotWork.id,
        `${DEMO_LABEL} Bac de stockage 3, passerelle nord`,
        zoneIds.get('TANK_FARM'),
        siteManager.id,
      ],
    );
    await audit('permit.created', 'permit', draftId);

    const submittedId = uuidv7();
    await client.query(
      `INSERT INTO permits
         (id, tenant_id, number, site_id, type_id, location, description, starts_at, ends_at,
          responsible_person_id, worker_ids, task_analysis_id, zone_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        submittedId,
        tenantId,
        await drawNumber('permit', PERMIT_NUMBER_DEFAULTS),
        siteIds[TASK_ANALYSIS.site],
        hotWork.id,
        `${DEMO_LABEL} Ligne produit, vanne V-12`,
        `${DEMO_LABEL} Découpe et soudure de la bride de la vanne remplacée.`,
        startsAt,
        endsAt,
        responsible,
        workers,
        analysisId,
        zoneIds.get('PRODUCT_LINE'),
        siteManager.id,
      ],
    );
    await audit('permit.created', 'permit', submittedId);
    await client.query(
      `UPDATE permits
          SET status = 'SUBMITTED', type_version_id = $2, submitted_at = now(),
              submitted_by = $3, version = version + 1
        WHERE id = $1`,
      [submittedId, hotWork.versionId, siteManager.id],
    );
    await audit('permit.submitted', 'permit', submittedId, ['DRAFT', 'SUBMITTED']);

    // Its lockout (P3-07), planned: applied and verified on site once the permit is approved.
    for (const point of PERMIT_ISOLATION_POINTS) {
      const pointId = uuidv7();
      await client.query(
        `INSERT INTO permit_isolation_points
           (id, tenant_id, permit_id, equipment, energy, method, lock_number, created_at,
            created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
        [
          pointId,
          tenantId,
          submittedId,
          point.equipment,
          point.energy,
          point.method,
          point.lockNumber,
          siteManager.id,
        ],
      );
      await audit('permit.isolation_added', 'permit', submittedId);
    }
  }

  return {
    tenant,
    accounts: [
      { email: administrator.email, profile: 'administrator' },
      { email: siteManager.email, profile: 'site-manager-s1' },
      { email: qhseManager.email, profile: 'qhse-manager' },
      { email: auditor.email, profile: 'auditor' },
    ],
    counts: {
      companies: Object.keys(COMPANIES).length,
      sites: SITES.length,
      departments,
      documents: DOCUMENTS.length,
      documentRecipients: DOCUMENTS.reduce(
        (total, document) => total + (document.recipients?.length ?? 0),
        0,
      ),
      classificationValues: CLASSIFICATION.length,
      incidents: INCIDENTS.length,
      capaActions: 1,
      riskMatrices: 1,
      risks: RISKS.length,
      checklists: 1,
      inspections: INSPECTIONS.length,
      audits: AUDITS.length,
      auditFindings,
      complianceFrameworks: 1,
      complianceAssessments: COMPLIANCE_FRAMEWORK.assessments.length,
      workedHours,
      kpiDefinitions: KPI_DEFINITIONS.length,
      people: PEOPLE.length,
      qualificationTypes: QUALIFICATION_TYPES.length,
      qualifications: QUALIFICATIONS.length,
      fitnessRecords: FITNESS.length,
      trainingCourses: TRAINING_COURSES.length,
      trainingSessions: 1,
      taskAnalyses: 1,
      ppeItems: PPE_ITEMS.length,
      ppeIssues: PPE_ISSUES.length,
      equipmentCategories: EQUIPMENT_CATEGORIES.length,
      equipment: EQUIPMENT.length,
      equipmentCheckTypes: EQUIPMENT_CHECK_TYPES.length,
      equipmentChecks: EQUIPMENT_CHECKS.length,
      equipmentCalibrations: EQUIPMENT_CALIBRATIONS.length,
      wasteTypes: WASTE_TYPES.length,
      wasteLots: WASTE_LOTS.length,
      wasteManifests: 1,
      spills: 1,
      emissionParameters: EMISSIONS.parameters.length,
      emissionPoints: 1,
      emissionReadings: EMISSIONS.readings.length,
      consumptionItems: CONSUMPTION_ITEMS.length,
      consumptions: CONSUMPTIONS.reduce(
        (sum, month) => sum + Object.keys(month.quantities).length,
        0,
      ),
      contractors: CONTRACTORS.length,
      permitTypes: PERMIT_TYPES.length,
      permits: 2,
      isolationPoints: PERMIT_ISOLATION_POINTS.length,
      permitZones: PERMIT_ZONES.length,
    },
  };
}
