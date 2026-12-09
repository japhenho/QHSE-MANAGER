import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ApplyComplianceFrameworkRequest,
  type ComplianceAssessmentQuery,
  type ComplianceAssessmentView,
  type ComplianceRegister,
  type ComplianceRegisterFramework,
  type ComplianceSite,
  type ComplianceStatus,
  complianceSummary,
  createComplianceAssessmentSchema,
  type CreateComplianceAssessmentRequest,
  ERROR_CODES,
  PERMISSIONS,
  todayIn,
  type WithdrawComplianceFrameworkRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import { AuditsService } from '../audits/audits.service.js';
import type { Actor } from '../auth/access.decorators.js';
import { CapaService } from '../capa/capa.service.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { definitionOf } from './compliance-frameworks.service.js';
import { failure, idTaken, isUniqueViolation, notFound } from './compliance.errors.js';

const READ = PERMISSIONS.COMPLIANCE_READ;
const ASSESS = PERMISSIONS.COMPLIANCE_ASSESS;
const SITE_LIMIT = 500;
const ASSESSMENT_LIMIT = 500;
const RESOURCE = 'compliance_register';

const SITE_SELECT = {
  id: true,
  name: true,
  companyId: true,
  timeZone: true,
  archivedAt: true,
  company: { select: { name: true } },
} as const;

const ASSESSMENT_INCLUDE = {
  creator: { select: { id: true, email: true } },
  frameworkVersion: { select: { number: true } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface AssessmentRow {
  id: string;
  frameworkId: string;
  versionId: string;
  requirementId: string;
  clause: string;
  status: ComplianceStatus;
  assessedOn: Date;
  evidence: string;
  auditFindingId: string | null;
  auditFindingReference: string | null;
  capaActionId: string | null;
  capaActionNumber: string | null;
  createdAt: Date;
  creator: { id: string; email: string };
  frameworkVersion: { number: number };
}

const siteView = (site: SiteRow): ComplianceSite => ({
  id: site.id,
  name: site.name,
  companyName: site.company.name,
  timeZone: site.timeZone,
});

const assessmentView = (row: AssessmentRow): ComplianceAssessmentView => ({
  id: row.id,
  requirementId: row.requirementId,
  clause: row.clause,
  status: row.status,
  assessedOn: row.assessedOn.toISOString().slice(0, 10),
  evidence: row.evidence,
  versionId: row.versionId,
  versionNumber: row.frameworkVersion.number,
  auditFinding:
    row.auditFindingId && row.auditFindingReference
      ? { id: row.auditFindingId, reference: row.auditFindingReference }
      : null,
  capaAction:
    row.capaActionId && row.capaActionNumber
      ? { id: row.capaActionId, number: row.capaActionNumber }
      : null,
  createdBy: row.creator,
  createdAt: row.createdAt.toISOString(),
});

/** Sites of the register: where one reads it or records assessments. */
function sitesVisibleTo(actor: Actor): object {
  return { OR: [READ, ASSESS].map((permission) => actor.scopeOf(permission).siteFilter()) };
}

/** A link refused by its module (unknown, invisible) reads as an invalid reference. */
async function referenceOf<T>(lookup: () => Promise<T>): Promise<T> {
  try {
    return await lookup();
  } catch (error) {
    if (error instanceof AppException && error.code === ERROR_CODES.NOT_FOUND) {
      throw failure('invalid_reference', 'The linked record is unknown', HttpStatus.BAD_REQUEST);
    }
    throw error;
  }
}

/**
 * The compliance register of sites (lot P3-10, D-16 option A). It lists the frameworks
 * applied to a site and the current state of each requirement of their published version:
 * the latest assessment, append-only (trigger), made on a day of the site's calendar. A new
 * version of a framework leaves past assessments as they were: the register says when the
 * current one was made on an earlier version. It is an internal self-assessment, neither a
 * certification nor a guarantee. Audit findings and corrective actions are checked through
 * their modules' services, never their tables.
 */
@Injectable()
export class ComplianceRegisterService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly audits: AuditsService,
    private readonly capa: CapaService,
  ) {}

  /** Active sites whose register the caller reads, by name. */
  sites(actor: Actor): Promise<ComplianceSite[]> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, sitesVisibleTo(actor)] },
        select: SITE_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return sites.map(siteView);
    });
  }

  register(actor: Actor, siteId: string): Promise<ComplianceRegister> {
    return this.db.run(async (tx) =>
      this.read(tx, actor, await this.requireSite(tx, actor, siteId)),
    );
  }

  /** Applies an active framework, with a published version, to the site. */
  apply(
    actor: Actor,
    siteId: string,
    input: ApplyComplianceFrameworkRequest,
  ): Promise<ComplianceRegister> {
    return this.db.run(async (tx) => {
      const site = await this.requireAssessable(tx, actor, siteId);
      const framework = await tx.complianceFramework.findFirst({
        where: { id: input.frameworkId },
        select: {
          id: true,
          code: true,
          status: true,
          versions: { where: { status: 'PUBLISHED' }, select: { id: true } },
        },
      });
      if (!framework) throw notFound('Compliance framework');
      if (framework.status !== 'ACTIVE' || framework.versions.length === 0) {
        throw failure('framework_unavailable', 'The framework is archived or not published');
      }
      const inForce = await tx.complianceSiteFramework.findFirst({
        where: { siteId, frameworkId: framework.id, withdrawnAt: null },
        select: { id: true },
      });
      if (inForce) throw failure('already_applied', 'The framework is already applied');
      const id = uuidv7();
      try {
        await tx.complianceSiteFramework.create({
          data: {
            id,
            tenantId: actor.tenantId,
            siteId,
            frameworkId: framework.id,
            appliedBy: actor.userId,
            appliedAt: this.clock.now(),
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw failure('already_applied', 'The framework is already applied');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'compliance.framework_applied',
        resource: { type: RESOURCE, id: siteId },
        metadata: { frameworkId: framework.id, code: framework.code, applicationId: id },
      });
      return this.read(tx, actor, site);
    });
  }

  /** Withdraws a framework from the site, with a reason; its assessments stay. */
  withdraw(
    actor: Actor,
    siteId: string,
    frameworkId: string,
    input: WithdrawComplianceFrameworkRequest,
  ): Promise<ComplianceRegister> {
    return this.db.run(async (tx) => {
      const site = await this.requireAssessable(tx, actor, siteId);
      const inForce = await tx.complianceSiteFramework.findFirst({
        where: { siteId, frameworkId, withdrawnAt: null },
        select: { id: true, framework: { select: { code: true } } },
      });
      if (!inForce) throw failure('not_applied', 'The framework is not applied to the site');
      const { count } = await tx.complianceSiteFramework.updateMany({
        where: { id: inForce.id, withdrawnAt: null },
        data: {
          withdrawnAt: this.clock.now(),
          withdrawnBy: actor.userId,
          withdrawalReason: input.reason,
        },
      });
      if (count === 0) throw failure('not_applied', 'The framework is not applied to the site');
      await this.audit.record(tx, {
        action: 'compliance.framework_withdrawn',
        resource: { type: RESOURCE, id: siteId },
        transition: { from: 'APPLIED', to: 'WITHDRAWN', reason: input.reason },
        metadata: { frameworkId, code: inForce.framework.code, applicationId: inForce.id },
      });
      return this.read(tx, actor, site);
    });
  }

  /** Records the state of a requirement on the site, on the published version. */
  async assess(
    actor: Actor,
    siteId: string,
    raw: CreateComplianceAssessmentRequest,
  ): Promise<ComplianceAssessmentView> {
    const input = createComplianceAssessmentSchema.parse(raw);
    const { id: clientId } = input;
    // The site is checked first: a link is never looked up for a site one cannot assess.
    const retried = await this.db.run(async (tx) => {
      await this.requireAssessable(tx, actor, siteId);
      if (!clientId) return null;
      const existing = await tx.complianceAssessment.findUnique({
        where: { id: clientId },
        include: ASSESSMENT_INCLUDE,
      });
      if (!existing) return null;
      // A retried recording (lost answer) gives the same assessment back to its author.
      if (existing.createdBy !== actor.userId || existing.siteId !== siteId) throw idTaken();
      return assessmentView(existing);
    });
    if (retried) return retried;

    const finding = input.auditFindingId
      ? await referenceOf(() => this.audits.actionSource(actor, input.auditFindingId as string))
      : null;
    const action = input.capaActionId
      ? await referenceOf(() => this.capa.reference(actor, input.capaActionId as string))
      : null;
    if ((finding && finding.siteId !== siteId) || (action && action.siteId !== siteId)) {
      throw failure(
        'invalid_reference',
        'A linked record belongs to another site',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.db.run(async (tx) => {
      const site = await this.requireAssessable(tx, actor, siteId);
      if (input.assessedOn > todayIn(site.timeZone, this.clock.now())) {
        throw failure('date_in_future', 'The day has not come on the site', HttpStatus.BAD_REQUEST);
      }
      const applied = await tx.complianceSiteFramework.findFirst({
        where: { siteId, frameworkId: input.frameworkId, withdrawnAt: null },
        select: {
          framework: {
            select: {
              status: true,
              versions: {
                where: { status: 'PUBLISHED' },
                select: { id: true, number: true, definition: true },
              },
            },
          },
        },
      });
      if (!applied) throw failure('not_applied', 'The framework is not applied to the site');
      const version = applied.framework.versions[0];
      if (applied.framework.status !== 'ACTIVE' || !version) {
        throw failure('framework_unavailable', 'The framework is archived or not published');
      }
      const requirement = definitionOf(version.definition).requirements.find(
        (candidate) => candidate.id === input.requirementId,
      );
      if (!requirement) {
        throw failure('unknown_requirement', 'The requirement is not in the published version');
      }
      const id = clientId ?? uuidv7();
      try {
        await tx.complianceAssessment.create({
          data: {
            id,
            tenantId: actor.tenantId,
            siteId,
            frameworkId: input.frameworkId,
            versionId: version.id,
            requirementId: requirement.id,
            clause: requirement.clause,
            status: input.status,
            assessedOn: new Date(`${input.assessedOn}T00:00:00Z`),
            evidence: input.evidence,
            auditFindingId: finding?.id ?? null,
            auditFindingReference: finding?.number ?? null,
            capaActionId: action?.id ?? null,
            capaActionNumber: action?.number ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // An identifier used in another tenant, invisible here.
        if (isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'compliance.assessed',
        resource: { type: RESOURCE, id: siteId },
        metadata: {
          assessmentId: id,
          frameworkId: input.frameworkId,
          requirementId: requirement.id,
          clause: requirement.clause,
          versionNumber: version.number,
          status: input.status,
        },
      });
      const row = await tx.complianceAssessment.findUniqueOrThrow({
        where: { id },
        include: ASSESSMENT_INCLUDE,
      });
      return assessmentView(row);
    });
  }

  /** The assessments of a requirement on the site, newest first, whatever the version. */
  assessments(
    actor: Actor,
    siteId: string,
    query: ComplianceAssessmentQuery,
  ): Promise<ComplianceAssessmentView[]> {
    return this.db.run(async (tx) => {
      await this.requireSite(tx, actor, siteId);
      const rows = await tx.complianceAssessment.findMany({
        where: { siteId, frameworkId: query.frameworkId, requirementId: query.requirementId },
        include: ASSESSMENT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ASSESSMENT_LIMIT,
      });
      return rows.map(assessmentView);
    });
  }

  // ---------------------------------------------------------------- reading

  /** A site whose register the caller reads; elsewhere, the answer of an unknown site. */
  private async requireSite(tx: TenantTransaction, actor: Actor, siteId: string): Promise<SiteRow> {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId }, sitesVisibleTo(actor)] },
      select: SITE_SELECT,
    });
    if (!site) throw notFound('Site');
    return site;
  }

  /** A site where the caller records assessments (403 if only read), still active. */
  private async requireAssessable(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await this.requireSite(tx, actor, siteId);
    if (!actor.scopeOf(ASSESS).coversSite(site)) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        'Recording the compliance of this site needs compliance:assess on it',
      );
    }
    if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
    return site;
  }

  private async read(
    tx: TenantTransaction,
    actor: Actor,
    site: SiteRow,
  ): Promise<ComplianceRegister> {
    const canAssess = site.archivedAt === null && actor.scopeOf(ASSESS).coversSite(site);
    const applications = await tx.complianceSiteFramework.findMany({
      where: { siteId: site.id, withdrawnAt: null },
      select: {
        appliedAt: true,
        applier: { select: { email: true } },
        framework: {
          select: {
            id: true,
            code: true,
            kind: true,
            title: true,
            status: true,
            versions: {
              where: { status: 'PUBLISHED' },
              select: { id: true, number: true, label: true, definition: true },
            },
          },
        },
      },
      orderBy: [{ framework: { code: 'asc' } }],
    });
    const frameworkIds = applications.map((application) => application.framework.id);
    // The latest assessment of each requirement of the applied frameworks.
    const latest = frameworkIds.length
      ? await tx.complianceAssessment.findMany({
          where: { siteId: site.id, frameworkId: { in: frameworkIds } },
          include: ASSESSMENT_INCLUDE,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          distinct: ['frameworkId', 'requirementId'],
        })
      : [];
    const current = new Map(
      latest.map((row) => [`${row.frameworkId}/${row.requirementId}`, row] as const),
    );

    const frameworks: ComplianceRegisterFramework[] = applications.map(
      ({ framework, appliedAt, applier }) => {
        const version = framework.versions[0] ?? null;
        const requirements = version
          ? definitionOf(version.definition).requirements.map((requirement) => {
              const row = current.get(`${framework.id}/${requirement.id}`);
              return {
                ...requirement,
                current: row ? assessmentView(row) : null,
                earlierVersion: row !== undefined && row.versionId !== version.id,
              };
            })
          : [];
        return {
          framework: {
            id: framework.id,
            code: framework.code,
            kind: framework.kind,
            title: framework.title,
            archived: framework.status === 'ARCHIVED',
          },
          version: version && { id: version.id, number: version.number, label: version.label },
          appliedAt: appliedAt.toISOString(),
          appliedBy: applier.email,
          requirements,
          summary: complianceSummary(
            requirements.map((requirement) => requirement.current?.status ?? null),
          ),
        };
      },
    );

    const available = canAssess
      ? await tx.complianceFramework.findMany({
          where: {
            status: 'ACTIVE',
            id: { notIn: frameworkIds },
            versions: { some: { status: 'PUBLISHED' } },
          },
          select: { id: true, code: true, title: true },
          orderBy: [{ code: 'asc' }, { id: 'asc' }],
          take: SITE_LIMIT,
        })
      : [];
    return { site: siteView(site), frameworks, available, canAssess };
  }
}
