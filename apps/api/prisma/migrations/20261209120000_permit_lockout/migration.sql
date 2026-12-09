CREATE TABLE "permit_isolation_points" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "permit_id" UUID NOT NULL,
    "equipment" TEXT NOT NULL,
    "energy" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "lock_number" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "applied_at" TIMESTAMPTZ(3),
    "applied_by" UUID,
    "verified_at" TIMESTAMPTZ(3),
    "verified_by" UUID,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "permit_isolation_points_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "permit_isolation_points_tenant_id_permit_id_idx" ON "permit_isolation_points"("tenant_id", "permit_id");

-- CreateIndex
CREATE UNIQUE INDEX "permit_isolation_points_tenant_id_id_key" ON "permit_isolation_points"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_permit_id_fkey" FOREIGN KEY ("tenant_id", "permit_id") REFERENCES "permits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_applied_by_fkey" FOREIGN KEY ("tenant_id", "applied_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_verified_by_fkey" FOREIGN KEY ("tenant_id", "verified_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_removed_by_fkey" FOREIGN KEY ("tenant_id", "removed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_isolation_points" ADD CONSTRAINT "permit_isolation_points_tenant_id_cancelled_by_fkey" FOREIGN KEY ("tenant_id", "cancelled_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "permit_isolation_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_isolation_points" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_isolation_points"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "permit_isolation_points"
  ADD CONSTRAINT "permit_isolation_points_status_check" CHECK ("status" IN (
    'PLANNED', 'APPLIED', 'VERIFIED', 'REMOVED', 'CANCELLED'
  )),
  ADD CONSTRAINT "permit_isolation_points_energy_check" CHECK ("energy" IN (
    'ELECTRICAL', 'MECHANICAL', 'HYDRAULIC', 'PNEUMATIC', 'THERMAL', 'CHEMICAL', 'GRAVITY', 'OTHER'
  )),
  ADD CONSTRAINT "permit_isolation_points_equipment_check"
    CHECK ("equipment" IS NOT NULL AND length(btrim("equipment")) > 0 AND char_length("equipment") <= 200),
  ADD CONSTRAINT "permit_isolation_points_method_check"
    CHECK ("method" IS NOT NULL AND length(btrim("method")) > 0 AND char_length("method") <= 200),
  ADD CONSTRAINT "permit_isolation_points_lock_number_check"
    CHECK ("lock_number" IS NULL OR (length(btrim("lock_number")) > 0 AND char_length("lock_number") <= 50)),
  ADD CONSTRAINT "permit_isolation_points_actors_check" CHECK (
    ("applied_at" IS NULL) = ("applied_by" IS NULL)
    AND ("verified_at" IS NULL) = ("verified_by" IS NULL)
    AND ("removed_at" IS NULL) = ("removed_by" IS NULL)
    AND ("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)
  ),
  -- Each status carries exactly the steps that lead to it.
  ADD CONSTRAINT "permit_isolation_points_steps_check" CHECK (
    ("applied_at" IS NOT NULL) = ("status" IN ('APPLIED', 'VERIFIED', 'REMOVED'))
    AND ("verified_at" IS NOT NULL) <= ("status" IN ('VERIFIED', 'REMOVED'))
    AND ("verified_at" IS NOT NULL) >= ("status" = 'VERIFIED')
    AND ("removed_at" IS NOT NULL) = ("status" = 'REMOVED')
    AND ("cancelled_at" IS NOT NULL) = ("status" = 'CANCELLED')
  ),
  -- Separation of duties: a point is verified by someone other than who applied it.
  ADD CONSTRAINT "permit_isolation_points_verifier_check"
    CHECK ("verified_by" IS NULL OR "verified_by" <> "applied_by");

-- Isolation points follow the permit: listed and cancelled while it is prepared (draft to
-- approved or suspended, before its end); applied and verified while it is approved or
-- suspended, before its end; removed unless it is closed, or active before its end. The
-- times are those the server writes, never now(). At most 50 points; nothing is deleted.
CREATE OR REPLACE FUNCTION permit_isolation_points_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  permit RECORD;
  point_count INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an isolation point is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  SELECT p."status", p."ends_at" INTO permit FROM "permits" AS p
    WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."permit_id";
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PLANNED' OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'an isolation point starts as planned' USING ERRCODE = 'check_violation';
    END IF;
    IF permit."status" NOT IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'SUSPENDED')
       OR (permit."status" IN ('APPROVED', 'SUSPENDED') AND NEW."created_at" >= permit."ends_at") THEN
      RAISE EXCEPTION 'isolation points are listed while the permit is prepared'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO point_count FROM "permit_isolation_points" AS i
      WHERE i."tenant_id" = NEW."tenant_id" AND i."permit_id" = NEW."permit_id";
    IF point_count >= 50 THEN
      RAISE EXCEPTION 'a permit has at most 50 isolation points' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."permit_id" <> OLD."permit_id" OR NEW."created_at" <> OLD."created_at"
     OR NEW."created_by" <> OLD."created_by" THEN
    RAISE EXCEPTION 'the permit and creation of an isolation point never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('REMOVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'a removed or cancelled isolation point changes no more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'each change of an isolation point is a new version'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."equipment" <> OLD."equipment" OR NEW."energy" <> OLD."energy"
      OR NEW."method" <> OLD."method" OR NEW."lock_number" IS DISTINCT FROM OLD."lock_number")
     AND NOT (OLD."status" = 'PLANNED' AND NEW."status" = 'PLANNED'
              AND permit."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'SUSPENDED')) THEN
    RAISE EXCEPTION 'only a planned isolation point of a prepared permit is edited'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."applied_at" IS DISTINCT FROM OLD."applied_at" AND OLD."applied_at" IS NOT NULL)
     OR (NEW."verified_at" IS DISTINCT FROM OLD."verified_at" AND OLD."verified_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'a step of an isolation point is never rewritten'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = OLD."status" THEN
    RETURN NEW;
  ELSIF OLD."status" = 'PLANNED' AND NEW."status" = 'APPLIED' THEN
    IF permit."status" NOT IN ('APPROVED', 'SUSPENDED') OR NEW."applied_at" >= permit."ends_at" THEN
      RAISE EXCEPTION 'an isolation point is applied on an approved or suspended permit'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" = 'APPLIED' AND NEW."status" = 'VERIFIED' THEN
    IF permit."status" NOT IN ('APPROVED', 'SUSPENDED') OR NEW."verified_at" >= permit."ends_at" THEN
      RAISE EXCEPTION 'an isolation point is verified on an approved or suspended permit'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" IN ('APPLIED', 'VERIFIED') AND NEW."status" = 'REMOVED' THEN
    IF permit."status" IN ('DRAFT', 'SUBMITTED', 'CLOSED', 'REJECTED')
       OR (permit."status" = 'ACTIVE' AND NEW."removed_at" < permit."ends_at") THEN
      RAISE EXCEPTION 'an isolation point is never removed while the permit is active'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" = 'PLANNED' AND NEW."status" = 'CANCELLED' THEN
    IF permit."status" NOT IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'SUSPENDED')
       OR (permit."status" IN ('APPROVED', 'SUSPENDED') AND NEW."cancelled_at" >= permit."ends_at") THEN
      RAISE EXCEPTION 'an isolation point is cancelled while the permit is prepared'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'an isolation point does not go from % to %', OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_isolation_points_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "permit_isolation_points"
  FOR EACH ROW EXECUTE FUNCTION permit_isolation_points_guard();

-- Activation and resumption (lot P3-06) now need, when the type requires a lockout, at
-- least one isolation point retained (neither removed nor cancelled), every one verified,
-- as `lockoutVerified` says (packages/shared). The other conditions are unchanged.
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
  IF (definition->>'lockoutRequired')::BOOLEAN AND (
    NOT EXISTS (
      SELECT 1 FROM "permit_isolation_points" AS i
      WHERE i."tenant_id" = p_permit."tenant_id" AND i."permit_id" = p_permit."id"
        AND i."status" = 'VERIFIED'
    ) OR EXISTS (
      SELECT 1 FROM "permit_isolation_points" AS i
      WHERE i."tenant_id" = p_permit."tenant_id" AND i."permit_id" = p_permit."id"
        AND i."status" IN ('PLANNED', 'APPLIED')
    )
  ) THEN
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

-- A permit is closed only once no isolation point stays applied or verified.
CREATE OR REPLACE FUNCTION permits_lockout_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'CLOSED' AND OLD."status" <> 'CLOSED' AND EXISTS (
    SELECT 1 FROM "permit_isolation_points" AS i
    WHERE i."tenant_id" = NEW."tenant_id" AND i."permit_id" = NEW."id"
      AND i."status" IN ('APPLIED', 'VERIFIED')
  ) THEN
    RAISE EXCEPTION 'a permit is closed once its isolation points are removed'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permits_lockout_guard"
  BEFORE UPDATE ON "permits"
  FOR EACH ROW EXECUTE FUNCTION permits_lockout_guard();
