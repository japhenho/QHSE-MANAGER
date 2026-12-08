-- CreateTable
CREATE TABLE "permits" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "type_version_id" UUID,
    "location" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "responsible_person_id" UUID,
    "worker_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "task_analysis_id" UUID,
    "inspection_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "extension_count" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "rejected_at" TIMESTAMPTZ(3),
    "activated_at" TIMESTAMPTZ(3),
    "activated_by" UUID,
    "suspended_at" TIMESTAMPTZ(3),
    "resumed_at" TIMESTAMPTZ(3),
    "extended_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "permits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permit_approvals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "permit_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "approver_id" UUID NOT NULL,
    "approved_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permit_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "permits_tenant_id_site_id_status_idx" ON "permits"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE INDEX "permits_tenant_id_status_ends_at_idx" ON "permits"("tenant_id", "status", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "permits_tenant_id_id_key" ON "permits"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "permits_tenant_id_number_key" ON "permits"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "permit_approvals_tenant_id_permit_id_idx" ON "permit_approvals"("tenant_id", "permit_id");

-- CreateIndex
CREATE UNIQUE INDEX "permit_approvals_permit_id_step_id_approver_id_key" ON "permit_approvals"("permit_id", "step_id", "approver_id");

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "permit_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_type_version_id_fkey" FOREIGN KEY ("tenant_id", "type_version_id") REFERENCES "permit_type_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_responsible_person_id_fkey" FOREIGN KEY ("tenant_id", "responsible_person_id") REFERENCES "people"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_task_analysis_id_fkey" FOREIGN KEY ("tenant_id", "task_analysis_id") REFERENCES "task_analyses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_inspection_id_fkey" FOREIGN KEY ("tenant_id", "inspection_id") REFERENCES "inspections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_submitted_by_fkey" FOREIGN KEY ("tenant_id", "submitted_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_activated_by_fkey" FOREIGN KEY ("tenant_id", "activated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_closed_by_fkey" FOREIGN KEY ("tenant_id", "closed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_approvals" ADD CONSTRAINT "permit_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_approvals" ADD CONSTRAINT "permit_approvals_tenant_id_permit_id_fkey" FOREIGN KEY ("tenant_id", "permit_id") REFERENCES "permits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_approvals" ADD CONSTRAINT "permit_approvals_tenant_id_approver_id_fkey" FOREIGN KEY ("tenant_id", "approver_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "permits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permits"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "permit_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_approvals"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

-- `EXPIRED` is never stored: it is derived from `ends_at` and the server's clock.
ALTER TABLE "permits"
  ADD CONSTRAINT "permits_status_check" CHECK ("status" IN (
    'DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'SUSPENDED', 'COMPLETED', 'CLOSED', 'REJECTED'
  )),
  ADD CONSTRAINT "permits_location_check" CHECK (char_length("location") <= 200),
  ADD CONSTRAINT "permits_description_check" CHECK (char_length("description") <= 4000),
  ADD CONSTRAINT "permits_period_check"
    CHECK ("starts_at" IS NULL OR "ends_at" IS NULL OR "starts_at" < "ends_at"),
  ADD CONSTRAINT "permits_workers_check" CHECK (cardinality("worker_ids") <= 30),
  ADD CONSTRAINT "permits_extension_count_check" CHECK ("extension_count" >= 0),
  ADD CONSTRAINT "permits_version_check"
    CHECK (("status" = 'DRAFT') = ("type_version_id" IS NULL)),
  ADD CONSTRAINT "permits_submission_check" CHECK (
    ("status" = 'DRAFT') = ("submitted_at" IS NULL)
    AND ("submitted_at" IS NULL) = ("submitted_by" IS NULL)
  ),
  ADD CONSTRAINT "permits_activation_check"
    CHECK (("activated_at" IS NULL) = ("activated_by" IS NULL)),
  ADD CONSTRAINT "permits_closure_check" CHECK (
    ("status" = 'CLOSED') = ("closed_at" IS NOT NULL)
    AND ("closed_at" IS NULL) = ("closed_by" IS NULL)
  );

-- How many of `workers` are not qualified and fit on `day` (a day of the site's calendar),
-- as `personEligibility` says (packages/shared): the latest fitness status assessed on or
-- before the day is fit (restrictions included) and still holds; each required type has a
-- qualification obtained by then, not over, and not withdrawn on or before the day.
CREATE OR REPLACE FUNCTION permit_ineligible_worker_count(
  p_tenant UUID, p_workers UUID[], p_required UUID[], p_day DATE, p_zone TEXT
) RETURNS INTEGER
LANGUAGE plpgsql STABLE AS $$
DECLARE
  ineligible INTEGER := 0;
  worker UUID;
  required UUID;
  fitness RECORD;
  qualified BOOLEAN;
BEGIN
  FOREACH worker IN ARRAY p_workers LOOP
    SELECT f."status", f."valid_until" INTO fitness FROM "person_fitness" AS f
      WHERE f."tenant_id" = p_tenant AND f."person_id" = worker AND f."assessed_on" <= p_day
      ORDER BY f."assessed_on" DESC, f."recorded_at" DESC
      LIMIT 1;
    IF NOT FOUND OR fitness."status" = 'UNFIT' OR fitness."valid_until" IS NULL
       OR fitness."valid_until" < p_day THEN
      ineligible := ineligible + 1;
      CONTINUE;
    END IF;
    FOREACH required IN ARRAY p_required LOOP
      SELECT EXISTS (
        SELECT 1 FROM "qualifications" AS q
        WHERE q."tenant_id" = p_tenant AND q."person_id" = worker AND q."type_id" = required
          AND q."obtained_on" <= p_day
          AND (q."expires_on" IS NULL OR q."expires_on" >= p_day)
          AND (q."withdrawn_at" IS NULL OR (q."withdrawn_at" AT TIME ZONE p_zone)::DATE > p_day)
      ) INTO qualified;
      IF NOT qualified THEN
        ineligible := ineligible + 1;
        EXIT;
      END IF;
    END LOOP;
  END LOOP;
  RETURN ineligible;
END;
$$;

-- What activating or resuming a permit at `p_at` needs from its version (the service
-- checks the same first and answers with a stable code): within the planned window; the
-- linked task analysis validated; a completed inspection of the checklist, after the
-- approval; no lockout required (lot P3-07 brings lockouts); every performer qualified
-- and fit on the site's day.
CREATE OR REPLACE FUNCTION permit_assert_activable(p_permit "permits", p_at TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql STABLE AS $$
DECLARE
  definition JSONB;
  zone TEXT;
  checklist UUID;
  required UUID[];
BEGIN
  SELECT v."definition" INTO definition FROM "permit_type_versions" AS v
    WHERE v."tenant_id" = p_permit."tenant_id" AND v."id" = p_permit."type_version_id";
  SELECT s."time_zone" INTO zone FROM "sites" AS s
    WHERE s."tenant_id" = p_permit."tenant_id" AND s."id" = p_permit."site_id";
  IF p_at IS NULL OR p_at < p_permit."starts_at" OR p_at >= p_permit."ends_at" THEN
    RAISE EXCEPTION 'a permit is active only within its planned window'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (definition->>'taskAnalysisRequired')::BOOLEAN AND NOT EXISTS (
    SELECT 1 FROM "task_analyses" AS a
    WHERE a."tenant_id" = p_permit."tenant_id" AND a."id" = p_permit."task_analysis_id"
      AND a."site_id" = p_permit."site_id" AND a."status" = 'VALIDATED'
  ) THEN
    RAISE EXCEPTION 'the task analysis of the permit is not validated'
      USING ERRCODE = 'check_violation';
  END IF;
  checklist := (definition->>'checklistTemplateId')::UUID;
  IF checklist IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "inspections" AS i
    WHERE i."tenant_id" = p_permit."tenant_id" AND i."id" = p_permit."inspection_id"
      AND i."site_id" = p_permit."site_id" AND i."template_id" = checklist
      AND i."status" IN ('COMPLETED', 'CLOSED') AND i."completed_at" >= p_permit."approved_at"
  ) THEN
    RAISE EXCEPTION 'the checklist of the permit is not completed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (definition->>'lockoutRequired')::BOOLEAN THEN
    RAISE EXCEPTION 'the lockout of the permit is not verified' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(array_agg(value::UUID), ARRAY[]::UUID[]) INTO required
    FROM jsonb_array_elements_text(definition->'qualificationTypeIds');
  IF cardinality(p_permit."worker_ids") = 0 OR permit_ineligible_worker_count(
    p_permit."tenant_id", p_permit."worker_ids", required, (p_at AT TIME ZONE zone)::DATE, zone
  ) > 0 THEN
    RAISE EXCEPTION 'a performer of the permit is not qualified or not fit'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- A permit is never deleted and starts as a draft; its number, site, type and requester
-- never change. Only a draft is edited, and only the transitions of the table happen: a
-- submission fixes a published version of the type and has nothing missing; approval needs
-- every step complete; activation and resumption re-check the conditions; an extension is
-- one more within the type's bounds, before the end; a permit past its end is only closed.
CREATE OR REPLACE FUNCTION permits_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  definition JSONB;
  step JSONB;
  max_hours INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a permit is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."extension_count" <> 0 OR NEW."inspection_id" IS NOT NULL THEN
      RAISE EXCEPTION 'a permit starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
     OR NEW."type_id" <> OLD."type_id" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the number, site, type and requester of a permit never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('CLOSED', 'REJECTED') THEN
    RAISE EXCEPTION 'a closed or rejected permit changes no more' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
    NEW."location" <> OLD."location" OR NEW."description" <> OLD."description"
    OR NEW."starts_at" IS DISTINCT FROM OLD."starts_at"
    OR NEW."responsible_person_id" IS DISTINCT FROM OLD."responsible_person_id"
    OR NEW."worker_ids" <> OLD."worker_ids"
    OR NEW."task_analysis_id" IS DISTINCT FROM OLD."task_analysis_id"
    OR NEW."type_version_id" IS DISTINCT FROM OLD."type_version_id"
  ) THEN
    RAISE EXCEPTION 'only a draft permit is edited' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."inspection_id" IS DISTINCT FROM OLD."inspection_id"
     AND NOT (OLD."status" = 'APPROVED' AND NEW."status" = 'ACTIVE') THEN
    RAISE EXCEPTION 'the inspection of a permit is given on activation'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (
    NEW."status" = OLD."status"
    OR (OLD."status", NEW."status") IN (
      ('DRAFT', 'SUBMITTED'), ('SUBMITTED', 'APPROVED'), ('SUBMITTED', 'REJECTED'),
      ('APPROVED', 'ACTIVE'), ('ACTIVE', 'SUSPENDED'), ('SUSPENDED', 'ACTIVE'),
      ('ACTIVE', 'COMPLETED'), ('SUSPENDED', 'COMPLETED'), ('COMPLETED', 'CLOSED'),
      ('APPROVED', 'CLOSED'), ('ACTIVE', 'CLOSED'), ('SUSPENDED', 'CLOSED')
    )
  ) THEN
    RAISE EXCEPTION 'a permit does not go from % to %', OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ends_at" IS DISTINCT FROM OLD."ends_at" AND OLD."status" <> 'DRAFT'
     AND NOT (OLD."status" = 'ACTIVE' AND NEW."status" = 'ACTIVE') THEN
    RAISE EXCEPTION 'the end of a permit changes only by an extension'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT v."definition" INTO definition FROM "permit_type_versions" AS v
    WHERE v."tenant_id" = NEW."tenant_id" AND v."id" = NEW."type_version_id";

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED' THEN
    max_hours := (definition->>'maxDurationHours')::INTEGER;
    IF NOT EXISTS (
      SELECT 1 FROM "permit_type_versions" AS v
      WHERE v."tenant_id" = NEW."tenant_id" AND v."id" = NEW."type_version_id"
        AND v."type_id" = NEW."type_id" AND v."status" = 'PUBLISHED'
    ) OR max_hours IS NULL OR btrim(NEW."location") = '' OR btrim(NEW."description") = ''
       OR NEW."starts_at" IS NULL OR NEW."ends_at" IS NULL
       OR NEW."responsible_person_id" IS NULL OR cardinality(NEW."worker_ids") = 0
       OR NEW."ends_at" - NEW."starts_at" > make_interval(hours => max_hours)
       OR ((definition->>'taskAnalysisRequired')::BOOLEAN AND NEW."task_analysis_id" IS NULL) THEN
      RAISE EXCEPTION 'a permit is submitted once nothing is missing, under a published version'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" = 'SUBMITTED' AND NEW."status" = 'APPROVED' THEN
    FOR step IN SELECT value FROM jsonb_array_elements(definition->'approvals'->'steps') LOOP
      IF (
        SELECT count(*) FROM "permit_approvals" AS a
        WHERE a."tenant_id" = NEW."tenant_id" AND a."permit_id" = NEW."id"
          AND a."step_id" = (step->>'id')::UUID
      ) < (step->>'count')::INTEGER THEN
        RAISE EXCEPTION 'a permit is approved once every step is' USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    IF NEW."approved_at" IS NULL THEN
      RAISE EXCEPTION 'an approved permit carries its approval time'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" = 'APPROVED' AND NEW."status" = 'ACTIVE' THEN
    PERFORM permit_assert_activable(NEW, NEW."activated_at");
  ELSIF OLD."status" = 'SUSPENDED' AND NEW."status" = 'ACTIVE' THEN
    IF NEW."resumed_at" IS NOT DISTINCT FROM OLD."resumed_at" THEN
      RAISE EXCEPTION 'a resumption carries its time' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM permit_assert_activable(NEW, NEW."resumed_at");
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'ACTIVE'
        AND NEW."ends_at" IS DISTINCT FROM OLD."ends_at" THEN
    max_hours := (definition->'extensions'->>'maxHours')::INTEGER;
    IF NEW."extension_count" <> OLD."extension_count" + 1
       OR NEW."extension_count" > (definition->'extensions'->>'maxCount')::INTEGER
       OR max_hours IS NULL OR NEW."ends_at" <= OLD."ends_at"
       OR NEW."ends_at" - OLD."ends_at" > make_interval(hours => max_hours)
       OR NEW."extended_at" IS NULL OR NEW."extended_at" IS NOT DISTINCT FROM OLD."extended_at"
       OR NEW."extended_at" >= OLD."ends_at" THEN
      RAISE EXCEPTION 'an extension stays within the bounds of the type, before the end'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'SUSPENDED' THEN
    IF NEW."suspended_at" IS NULL OR NEW."suspended_at" >= OLD."ends_at" THEN
      RAISE EXCEPTION 'a permit past its end is not suspended' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."status" = 'COMPLETED' AND OLD."status" <> 'COMPLETED' THEN
    IF NEW."completed_at" IS NULL OR NEW."completed_at" >= OLD."ends_at" THEN
      RAISE EXCEPTION 'a permit past its end is closed, not completed'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."status" = 'CLOSED' AND OLD."status" IN ('APPROVED', 'ACTIVE', 'SUSPENDED') THEN
    IF NEW."closed_at" < OLD."ends_at" THEN
      RAISE EXCEPTION 'only an expired permit is closed without being completed'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."extension_count" <> OLD."extension_count" AND NOT (
    OLD."status" = 'ACTIVE' AND NEW."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'only an active permit is extended' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permits_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "permits"
  FOR EACH ROW EXECUTE FUNCTION permits_guard();

-- Approvals are appended, never changed: one per approver and step, on a submitted
-- permit, in the order of the steps, while the step still lacks approvers; under
-- separation of duties, never by the requester nor by an approver of another step.
CREATE OR REPLACE FUNCTION permit_approvals_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  permit RECORD;
  definition JSONB;
  step JSONB;
  found BOOLEAN := FALSE;
  given INTEGER;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an approval is never changed nor deleted' USING ERRCODE = 'check_violation';
  END IF;
  SELECT p."status", p."type_version_id", p."created_by", p."submitted_by" INTO permit
    FROM "permits" AS p WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."permit_id";
  IF permit."status" <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'only a submitted permit is approved' USING ERRCODE = 'check_violation';
  END IF;
  SELECT v."definition" INTO definition FROM "permit_type_versions" AS v
    WHERE v."tenant_id" = NEW."tenant_id" AND v."id" = permit."type_version_id";
  FOR step IN SELECT value FROM jsonb_array_elements(definition->'approvals'->'steps') LOOP
    SELECT count(*) INTO given FROM "permit_approvals" AS a
      WHERE a."tenant_id" = NEW."tenant_id" AND a."permit_id" = NEW."permit_id"
        AND a."step_id" = (step->>'id')::UUID;
    IF (step->>'id')::UUID = NEW."step_id" THEN
      IF given >= (step->>'count')::INTEGER THEN
        RAISE EXCEPTION 'this step has its approvers' USING ERRCODE = 'check_violation';
      END IF;
      found := TRUE;
      EXIT;
    END IF;
    IF given < (step->>'count')::INTEGER THEN
      RAISE EXCEPTION 'steps are approved in order' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'unknown approval step' USING ERRCODE = 'check_violation';
  END IF;
  IF (definition->'approvals'->>'separationOfDuties')::BOOLEAN AND (
    NEW."approver_id" = permit."created_by" OR NEW."approver_id" = permit."submitted_by"
    OR EXISTS (
      SELECT 1 FROM "permit_approvals" AS a
      WHERE a."tenant_id" = NEW."tenant_id" AND a."permit_id" = NEW."permit_id"
        AND a."approver_id" = NEW."approver_id"
    )
  ) THEN
    RAISE EXCEPTION 'separation of duties: requester or approver of another step'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_approvals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "permit_approvals"
  FOR EACH ROW EXECUTE FUNCTION permit_approvals_guard();
