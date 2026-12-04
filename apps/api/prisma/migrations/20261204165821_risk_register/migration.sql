-- CreateEnum
CREATE TYPE "risk_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "risk_assessment_status" AS ENUM ('DRAFT', 'VALIDATED', 'SUPERSEDED');

-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'RISK';

-- CreateTable
CREATE TABLE "risks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "risk_status" NOT NULL DEFAULT 'ACTIVE',
    "site_id" UUID NOT NULL,
    "activity" VARCHAR(200) NOT NULL,
    "hazard" VARCHAR(200) NOT NULL,
    "consequences" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "risks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_assessments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "risk_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "risk_assessment_status" NOT NULL DEFAULT 'DRAFT',
    "initial_likelihood" INTEGER,
    "initial_severity" INTEGER,
    "residual_likelihood" INTEGER,
    "residual_severity" INTEGER,
    "initial_level" VARCHAR(32),
    "residual_level" VARCHAR(32),
    "measures" JSONB NOT NULL DEFAULT '[]',
    "matrix_version_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validated_by" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "superseded_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "risk_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "risks_tenant_id_site_id_idx" ON "risks"("tenant_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "risks_tenant_id_id_key" ON "risks"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "risks_tenant_id_number_key" ON "risks"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "risk_assessments_tenant_id_id_key" ON "risk_assessments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_assessments_risk_id_number_key" ON "risk_assessments"("risk_id", "number");

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_risk_id_fkey" FOREIGN KEY ("tenant_id", "risk_id") REFERENCES "risks"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_matrix_version_id_fkey" FOREIGN KEY ("tenant_id", "matrix_version_id") REFERENCES "risk_matrix_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_validated_by_fkey" FOREIGN KEY ("tenant_id", "validated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-09): isolation and integrity of the risk register.
-- ---------------------------------------------------------------------------

ALTER TABLE "risks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "risks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "risks"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "risk_assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "risk_assessments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "risk_assessments"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "risks"
  ADD CONSTRAINT "risks_archived_check" CHECK (
    ("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)
  );

-- At most one draft and one assessment in force per risk.
CREATE UNIQUE INDEX "risk_assessments_one_draft_idx"
  ON "risk_assessments" ("risk_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "risk_assessments_one_validated_idx"
  ON "risk_assessments" ("risk_id") WHERE "status" = 'VALIDATED';
CREATE INDEX "risk_assessments_matrix_version_idx"
  ON "risk_assessments" ("tenant_id", "matrix_version_id");

ALTER TABLE "risk_assessments"
  ADD CONSTRAINT "risk_assessments_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "risk_assessments_ratings_check" CHECK (
    COALESCE("initial_likelihood", 1) >= 1 AND COALESCE("initial_severity", 1) >= 1
    AND COALESCE("residual_likelihood", 1) >= 1 AND COALESCE("residual_severity", 1) >= 1
  ),
  ADD CONSTRAINT "risk_assessments_measures_check" CHECK (jsonb_typeof("measures") = 'array'),
  ADD CONSTRAINT "risk_assessments_validated_check" CHECK (
    ("status" = 'DRAFT') = ("validated_at" IS NULL)
    AND ("validated_at" IS NULL) = ("validated_by" IS NULL)
  ),
  ADD CONSTRAINT "risk_assessments_superseded_check" CHECK (
    ("status" = 'SUPERSEDED') = ("superseded_at" IS NOT NULL)
  );

-- A risk is never deleted; its identity and site never change; an archived risk's
-- content is frozen until it is restored.
CREATE OR REPLACE FUNCTION risks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'risks cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.site_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.site_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a risk is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'ARCHIVED' AND NEW.status = 'ARCHIVED'
     AND (NEW.activity, NEW.hazard, NEW.consequences)
         IS DISTINCT FROM (OLD.activity, OLD.hazard, OLD.consequences) THEN
    RAISE EXCEPTION 'an archived risk is read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "risks_guard"
  BEFORE UPDATE OR DELETE ON "risks"
  FOR EACH ROW EXECUTE FUNCTION risks_guard();

-- An assessment is never deleted and is created as a draft of an active risk. Only a
-- draft changes; it moves DRAFT -> VALIDATED -> SUPERSEDED. A validated assessment is
-- complete, its levels are those of its matrix version's grid, and it has a control
-- measure when one of its levels demands one.
CREATE OR REPLACE FUNCTION risk_assessments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  matrix jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'risk assessments cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a risk assessment is created as a draft'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'SUPERSEDED' THEN
      RAISE EXCEPTION 'a superseded risk assessment is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (NEW.id, NEW.tenant_id, NEW.risk_id, NEW.number, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.risk_id, OLD.number, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'the identity of a risk assessment is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'VALIDATED')
       AND NOT (OLD.status = 'VALIDATED' AND NEW.status = 'SUPERSEDED') THEN
      RAISE EXCEPTION 'this change of status of a risk assessment is not allowed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.status = 'VALIDATED'
       AND (NEW.initial_likelihood, NEW.initial_severity, NEW.residual_likelihood,
            NEW.residual_severity, NEW.initial_level, NEW.residual_level, NEW.measures,
            NEW.matrix_version_id, NEW.validated_by, NEW.validated_at)
           IS DISTINCT FROM
           (OLD.initial_likelihood, OLD.initial_severity, OLD.residual_likelihood,
            OLD.residual_severity, OLD.initial_level, OLD.residual_level, OLD.measures,
            OLD.matrix_version_id, OLD.validated_by, OLD.validated_at) THEN
      RAISE EXCEPTION 'a validated risk assessment is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.status IN ('DRAFT', 'VALIDATED') AND (TG_OP = 'INSERT' OR OLD.status = 'DRAFT')
     AND NOT EXISTS (SELECT 1 FROM risks r WHERE r.id = NEW.risk_id AND r.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'an archived risk is not assessed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'VALIDATED' AND (TG_OP = 'INSERT' OR OLD.status = 'DRAFT') THEN
    SELECT v.definition INTO matrix FROM risk_matrix_versions v
     WHERE v.id = NEW.matrix_version_id AND v.status = 'PUBLISHED';
    IF matrix IS NULL THEN
      RAISE EXCEPTION 'a risk assessment is validated on a published matrix version'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.initial_level IS NULL OR NEW.residual_level IS NULL
       OR NEW.initial_level IS DISTINCT FROM
          matrix -> 'grid' -> (NEW.initial_likelihood - 1) ->> (NEW.initial_severity - 1)
       OR NEW.residual_level IS DISTINCT FROM
          matrix -> 'grid' -> (NEW.residual_likelihood - 1) ->> (NEW.residual_severity - 1) THEN
      RAISE EXCEPTION 'the levels of a risk assessment are those of its matrix grid'
        USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(NEW.measures) = 0 AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(matrix -> 'levels') AS level
          WHERE level ->> 'code' IN (NEW.initial_level, NEW.residual_level)
            AND (level ->> 'requiresMeasures')::boolean
       ) THEN
      RAISE EXCEPTION 'this risk level demands a control measure'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "risk_assessments_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "risk_assessments"
  FOR EACH ROW EXECUTE FUNCTION risk_assessments_guard();
