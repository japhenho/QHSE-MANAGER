import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Architecture rule (ADR 0002): business code reaches the database only through
 * `TenantDatabase`. Importing the raw Prisma client, the Prisma packages or the `pg`
 * driver anywhere else would bypass barrier 1 of tenant isolation.
 */
const SRC = path.join(import.meta.dirname);

interface Restriction {
  /** Matches the module specifier of an import. */
  readonly pattern: RegExp;
  readonly label: string;
  /** Directories (relative to src, POSIX separators) allowed to import it. */
  readonly allowedIn: readonly string[];
}

const RESTRICTIONS: readonly Restriction[] = [
  {
    pattern: /(^|\/)generated\/prisma(\/|$)/,
    label: 'generated Prisma client',
    allowedIn: ['prisma/', 'tenancy/'],
  },
  { pattern: /^@prisma\//, label: 'Prisma packages', allowedIn: ['prisma/', 'tenancy/'] },
  // The health probe only pings the database; it reads no table.
  {
    pattern: /(^|\/)prisma\.service(\.js)?$/,
    label: 'raw PrismaService',
    allowedIn: ['prisma/', 'tenancy/', 'health/'],
  },
  { pattern: /^pg$/, label: 'pg driver', allowedIn: ['cli/', 'tenancy/provisioning/'] },
];

const IMPORT_PATTERN =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;

export function findViolations(relativeFile: string, source: string): string[] {
  const violations: string[] = [];
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? '';
    for (const restriction of RESTRICTIONS) {
      if (!restriction.pattern.test(specifier)) continue;
      if (restriction.allowedIn.some((dir) => relativeFile.startsWith(dir))) continue;
      violations.push(`${relativeFile} imports the ${restriction.label} ("${specifier}")`);
    }
  }
  return violations;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'generated' ? [] : sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}

describe('architecture: database access', () => {
  it('no module outside the allowed ones imports a raw database client', () => {
    const violations = sourceFiles(SRC).flatMap((file) =>
      findViolations(
        path.relative(SRC, file).split(path.sep).join('/'),
        readFileSync(file, 'utf8'),
      ),
    );
    expect(violations).toEqual([]);
  });

  it.each([
    ["import { PrismaClient } from '../generated/prisma/client.js';", 'generated Prisma client'],
    ["import type { Prisma } from '../../generated/prisma/client.js';", 'generated Prisma client'],
    ["import { PrismaPg } from '@prisma/adapter-pg';", 'Prisma packages'],
    ["import { PrismaService } from '../prisma/prisma.service.js';", 'raw PrismaService'],
    ["const { PrismaService } = await import('../prisma/prisma.service.js');", 'raw PrismaService'],
    ["export { PrismaService } from '../prisma/prisma.service.js';", 'raw PrismaService'],
    ["import pg from 'pg';", 'pg driver'],
  ])('detects a forbidden import in a business module: %s', (source, label) => {
    expect(findViolations('incidents/incidents.service.ts', source)).toEqual([
      expect.stringContaining(label),
    ]);
  });

  it('accepts the tenant database in a business module', () => {
    const source = "import { TenantDatabase } from '../tenancy/index.js';";
    expect(findViolations('incidents/incidents.service.ts', source)).toEqual([]);
  });

  it('only lets the health module use the raw service, not the generated client', () => {
    expect(
      findViolations(
        'health/health.service.ts',
        "import { PrismaService } from '../prisma/prisma.service.js';",
      ),
    ).toEqual([]);
    expect(
      findViolations(
        'health/health.service.ts',
        "import { PrismaClient } from '../generated/prisma/client.js';",
      ),
    ).toHaveLength(1);
  });
});

/**
 * Module boundaries (lots P2-06, P2-11): a record names a record of another domain by its
 * identifier and asks that domain's module about it through its public service. The CAPA
 * module never reads the tables of the modules its actions come from; the inspection
 * module never reads the checklist tables (it asks `ChecklistsService`).
 */
const FOREIGN_TABLES: Record<string, RegExp> = {
  capa: /\btx\.(incident\w*|investigation\w*|risk\w*|inspection\w*|auditFinding\w*|equipment\w*|spill\w*|emission\w*)\b/g,
  inspections: /\btx\.(checklist\w*|capa\w*)\b/g,
  kpi: /\btx\.(incident\w*|capa\w*|inspection\w*|workedHours\w*)\b/g,
  dashboard: /\btx\.(incident\w*|capa\w*|inspection\w*|kpi\w*|workedHours\w*)\b/g,
  // People and their sites are read through `PeopleService`; `personFitness` is its own.
  qualifications: /\btx\.(person|site|company|training\w*)\b/g,
  // People are read through `PeopleService`, qualification types and the delivered
  // qualifications through the services of `qualifications`.
  trainings: /\btx\.(person\w*|qualification\w*)\b/g,
  // The risk matrix of the site is read through `RisksService`, never its tables.
  'task-analyses': /\btx\.(risk\w*)\b/g,
  risks: /\btx\.(taskAnalysis\w*)\b/g,
  // People are read through `PeopleService`, never the `people` table.
  ppe: /\btx\.(person\w*|qualification\w*|training\w*)\b/g,
  // Qualification types and checklist templates are read through their services.
  permits:
    /\btx\.(qualification\w*|checklist\w*|taskAnalysis\w*|person\w*|inspection\w*|contractor\w*)\b/g,
  // Checklist templates and people are read through their services; corrective actions
  // through the CAPA module.
  audits: /\btx\.(checklist\w*|person\w*|capa\w*)\b/g,
  // Audit findings and corrective actions are checked through their modules' services.
  compliance: /\btx\.(audit(?!Event)\w*|capa\w*)\b/g,
  // Contractors (P3-12): people, hours and permits are other modules' tables; those
  // modules read contractors through `ContractorsService`.
  contractors: /\btx\.(person\w*|workedHours\w*|contractorWorkedHours|permit\w*)\b/g,
  people: /\btx\.(contractor\w*)\b/g,
  'worked-hours': /\btx\.(contractor(?!WorkedHours)\w*)\b/g,
  // Waste (P4-05): the collector of a removal (P4-06) is read through `ContractorsService`.
  waste: /\btx\.(contractor\w*|person\w*)\b/g,
  // Spills (P4-07): the incident named is read through `IncidentsService`.
  spills: /\btx\.(incident\w*|capa\w*)\b/g,
  // Emissions (P4-08): the instrument of a reading is read through
  // `EquipmentCalibrationsService`.
  emissions: /\btx\.(equipment\w*|capa\w*)\b/g,
  // Consumptions (P4-09) share the calendar rules of the worked hours, never their tables.
  consumptions: /\btx\.(workedHours\w*|waste\w*|emission\w*)\b/g,
  // Offline packs (P5-03): every section comes from its domain's service; only the site
  // itself is located here.
  offline: /\btx\.(?!site\b)\w+/g,
};

export function findForeignReads(module: string, source: string): string[] {
  const pattern = FOREIGN_TABLES[module];
  return pattern ? [...source.matchAll(pattern)].map((match) => match[0]) : [];
}

describe('architecture: module boundaries', () => {
  it.each(Object.keys(FOREIGN_TABLES))('the %s module reads no foreign table', (module) => {
    const reads = sourceFiles(path.join(SRC, module)).flatMap((file) =>
      findForeignReads(module, readFileSync(file, 'utf8')).map(
        (read) => `${path.relative(SRC, file)}: ${read}`,
      ),
    );
    expect(reads).toEqual([]);
  });

  it('detects such a read', () => {
    expect(findForeignReads('capa', 'await tx.incident.findFirst({ where });')).toEqual([
      'tx.incident',
    ]);
    expect(findForeignReads('capa', 'tx.investigationMember.count()')).toEqual([
      'tx.investigationMember',
    ]);
    expect(findForeignReads('capa', 'tx.inspectionFinding.findFirst()')).toEqual([
      'tx.inspectionFinding',
    ]);
    expect(findForeignReads('inspections', 'tx.checklistTemplateVersion.findFirst()')).toEqual([
      'tx.checklistTemplateVersion',
    ]);
    expect(findForeignReads('qualifications', 'await tx.person.findFirst()')).toEqual([
      'tx.person',
    ]);
    expect(findForeignReads('qualifications', 'await tx.personFitness.findMany()')).toEqual([]);
    expect(findForeignReads('trainings', 'await tx.qualificationType.findMany()')).toEqual([
      'tx.qualificationType',
    ]);
    expect(findForeignReads('trainings', 'await tx.trainingSession.findMany()')).toEqual([]);
    expect(findForeignReads('task-analyses', 'await tx.riskMatrixVersion.findFirst()')).toEqual([
      'tx.riskMatrixVersion',
    ]);
    expect(findForeignReads('task-analyses', 'await tx.taskAnalysis.findMany()')).toEqual([]);
    expect(findForeignReads('ppe', 'await tx.person.findFirst()')).toEqual(['tx.person']);
    expect(findForeignReads('offline', 'await tx.equipment.findMany()')).toEqual(['tx.equipment']);
    expect(findForeignReads('offline', 'await tx.site.findFirst()')).toEqual([]);
    expect(findForeignReads('ppe', 'await tx.ppeIssue.findMany()')).toEqual([]);
    expect(findForeignReads('permits', 'await tx.checklistTemplate.findFirst()')).toEqual([
      'tx.checklistTemplate',
    ]);
    expect(findForeignReads('permits', 'await tx.permitType.findMany()')).toEqual([]);
    expect(findForeignReads('capa', 'await tx.capaAction.findMany()')).toEqual([]);
    expect(findForeignReads('audits', 'await tx.person.findMany()')).toEqual(['tx.person']);
    expect(findForeignReads('audits', 'await tx.auditFinding.findMany()')).toEqual([]);
    expect(findForeignReads('inspections', 'await tx.inspection.findMany()')).toEqual([]);
  });
});
