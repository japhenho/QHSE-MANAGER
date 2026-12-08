-- CreateTable
CREATE TABLE "task_analyses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "team" TEXT NOT NULL DEFAULT '',
    "content" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "matrix_version_id" UUID,
    "copied_from_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "validated_by" UUID,
    "retired_at" TIMESTAMPTZ(3),
    "retired_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "task_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_analyses_tenant_id_site_id_status_idx" ON "task_analyses"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "task_analyses_tenant_id_id_key" ON "task_analyses"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "task_analyses_tenant_id_number_key" ON "task_analyses"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_matrix_version_id_fkey" FOREIGN KEY ("tenant_id", "matrix_version_id") REFERENCES "risk_matrix_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_copied_from_id_fkey" FOREIGN KEY ("tenant_id", "copied_from_id") REFERENCES "task_analyses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_submitted_by_fkey" FOREIGN KEY ("tenant_id", "submitted_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_validated_by_fkey" FOREIGN KEY ("tenant_id", "validated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_analyses" ADD CONSTRAINT "task_analyses_tenant_id_retired_by_fkey" FOREIGN KEY ("tenant_id", "retired_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "task_analyses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_analyses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "task_analyses"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

-- A draft is rated on the matrix in force (no version kept); from submission on, the
-- version is fixed, with who submitted it; validated and retired carry who and when.
ALTER TABLE "task_analyses"
  ADD CONSTRAINT "task_analyses_status_check"
    CHECK ("status" IN ('DRAFT', 'SUBMITTED', 'VALIDATED', 'RETIRED')),
  ADD CONSTRAINT "task_analyses_title_check"
    CHECK (btrim("title") <> '' AND char_length("title") <= 200),
  ADD CONSTRAINT "task_analyses_team_check" CHECK (char_length("team") <= 1000),
  ADD CONSTRAINT "task_analyses_content_check"
    CHECK (jsonb_typeof("content") = 'object' AND jsonb_typeof("content"->'steps') = 'array'),
  ADD CONSTRAINT "task_analyses_submission_check" CHECK (
    ("status" = 'DRAFT') = ("matrix_version_id" IS NULL)
    AND ("status" = 'DRAFT') = ("submitted_at" IS NULL)
    AND ("submitted_at" IS NULL) = ("submitted_by" IS NULL)
  ),
  ADD CONSTRAINT "task_analyses_validation_check" CHECK (
    ("status" IN ('VALIDATED', 'RETIRED')) = ("validated_at" IS NOT NULL)
    AND ("validated_at" IS NULL) = ("validated_by" IS NULL)
  ),
  ADD CONSTRAINT "task_analyses_retirement_check" CHECK (
    ("status" = 'RETIRED') = ("retired_at" IS NOT NULL)
    AND ("retired_at" IS NULL) = ("retired_by" IS NULL)
  );

-- The shared rules of `taskAnalysisBlockers`, counted on a matrix definition: at least one
-- step; each step described, with a hazard; each hazard described, with a described
-- measure, both ratings inside the matrix, and a justification when the residual level
-- still demands measures. A missing matrix counts as one.
CREATE OR REPLACE FUNCTION task_analysis_blocker_count(content JSONB, definition JSONB)
RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  blockers INTEGER := 0;
  step JSONB;
  hazard JSONB;
  measure JSONB;
  which TEXT;
  l INTEGER;
  s INTEGER;
  code TEXT;
  demanding BOOLEAN;
BEGIN
  IF definition IS NULL THEN
    blockers := blockers + 1;
  END IF;
  IF jsonb_array_length(content->'steps') = 0 THEN
    RETURN blockers + 1;
  END IF;
  FOR step IN SELECT value FROM jsonb_array_elements(content->'steps') LOOP
    IF btrim(coalesce(step->>'description', '')) = '' THEN blockers := blockers + 1; END IF;
    IF jsonb_array_length(step->'hazards') = 0 THEN blockers := blockers + 1; END IF;
    FOR hazard IN SELECT value FROM jsonb_array_elements(step->'hazards') LOOP
      IF btrim(coalesce(hazard->>'description', '')) = '' THEN blockers := blockers + 1; END IF;
      IF jsonb_array_length(hazard->'measures') = 0 THEN blockers := blockers + 1; END IF;
      FOR measure IN SELECT value FROM jsonb_array_elements(hazard->'measures') LOOP
        IF btrim(coalesce(measure->>'description', '')) = '' THEN
          blockers := blockers + 1;
        END IF;
      END LOOP;
      IF definition IS NOT NULL THEN
        FOREACH which IN ARRAY ARRAY['initial', 'residual'] LOOP
          l := (hazard->which->>'likelihood')::INTEGER;
          s := (hazard->which->>'severity')::INTEGER;
          code := NULL;
          IF l BETWEEN 1 AND jsonb_array_length(definition->'likelihood')
             AND s BETWEEN 1 AND jsonb_array_length(definition->'severity') THEN
            code := definition->'grid'->(l - 1)->>(s - 1);
          END IF;
          IF code IS NULL THEN
            blockers := blockers + 1;
          ELSIF which = 'residual' THEN
            SELECT (level->>'requiresMeasures')::BOOLEAN INTO demanding
              FROM jsonb_array_elements(definition->'levels') AS level
              WHERE level->>'code' = code;
            IF demanding AND btrim(coalesce(hazard->>'justification', '')) = '' THEN
              blockers := blockers + 1;
            END IF;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
  RETURN blockers;
END;
$$;

-- An analysis is never deleted and starts as a draft; its number, site, origin and author
-- never change. Only a draft's title, team and content change. Submission needs a fixed
-- matrix version and no blocker on it; validation, someone other than the author and the
-- submitter; a validated analysis is only retired, and a retired one changes no more.
CREATE OR REPLACE FUNCTION task_analyses_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  matrix_definition JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a task analysis is never deleted: retire it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'a task analysis starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
     OR NEW."copied_from_id" IS DISTINCT FROM OLD."copied_from_id"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the number, site, origin and author of an analysis never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'RETIRED' THEN
    RAISE EXCEPTION 'a retired analysis changes no more' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
    NEW."title" <> OLD."title" OR NEW."team" <> OLD."team" OR NEW."content" <> OLD."content"
  ) THEN
    RAISE EXCEPTION 'only a draft analysis is edited' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'VALIDATED' AND (
    NEW."status" <> 'RETIRED'
    OR NEW."matrix_version_id" IS DISTINCT FROM OLD."matrix_version_id"
    OR NEW."validated_at" IS DISTINCT FROM OLD."validated_at"
    OR NEW."validated_by" IS DISTINCT FROM OLD."validated_by"
    OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
    OR NEW."submitted_by" IS DISTINCT FROM OLD."submitted_by"
  ) THEN
    RAISE EXCEPTION 'a validated analysis is only retired' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'SUBMITTED' AND OLD."status" = 'DRAFT' THEN
    SELECT v."definition" INTO matrix_definition FROM "risk_matrix_versions" AS v
      WHERE v."tenant_id" = NEW."tenant_id" AND v."id" = NEW."matrix_version_id";
    IF task_analysis_blocker_count(NEW."content", matrix_definition) > 0 THEN
      RAISE EXCEPTION 'an analysis is submitted once nothing is missing'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'VALIDATED' AND OLD."status" = 'SUBMITTED' AND (
    NEW."validated_by" = NEW."created_by" OR NEW."validated_by" = NEW."submitted_by"
  ) THEN
    RAISE EXCEPTION 'an analysis is validated by someone other than its author'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "task_analyses_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "task_analyses"
  FOR EACH ROW EXECUTE FUNCTION task_analyses_guard();
