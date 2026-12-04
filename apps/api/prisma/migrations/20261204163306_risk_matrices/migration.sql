-- CreateEnum
CREATE TYPE "risk_matrix_version_status" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "risk_matrices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "risk_matrices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_matrix_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "matrix_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "risk_matrix_version_status" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "risk_matrix_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "risk_matrices_tenant_id_id_key" ON "risk_matrices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_matrix_versions_tenant_id_id_key" ON "risk_matrix_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_matrix_versions_matrix_id_number_key" ON "risk_matrix_versions"("matrix_id", "number");

-- AddForeignKey
ALTER TABLE "risk_matrices" ADD CONSTRAINT "risk_matrices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrices" ADD CONSTRAINT "risk_matrices_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrices" ADD CONSTRAINT "risk_matrices_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrix_versions" ADD CONSTRAINT "risk_matrix_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrix_versions" ADD CONSTRAINT "risk_matrix_versions_tenant_id_matrix_id_fkey" FOREIGN KEY ("tenant_id", "matrix_id") REFERENCES "risk_matrices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrix_versions" ADD CONSTRAINT "risk_matrix_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_matrix_versions" ADD CONSTRAINT "risk_matrix_versions_tenant_id_published_by_fkey" FOREIGN KEY ("tenant_id", "published_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-08): isolation and integrity of risk matrices.
-- ---------------------------------------------------------------------------

ALTER TABLE "risk_matrices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "risk_matrices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "risk_matrices"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "risk_matrix_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "risk_matrix_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "risk_matrix_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- One matrix for the whole tenant (no site), one per site.
CREATE UNIQUE INDEX "risk_matrices_place_key"
  ON "risk_matrices" ("tenant_id", "site_id") NULLS NOT DISTINCT;

-- At most one draft and one published version per matrix.
CREATE UNIQUE INDEX "risk_matrix_versions_one_draft_idx"
  ON "risk_matrix_versions" ("matrix_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "risk_matrix_versions_one_published_idx"
  ON "risk_matrix_versions" ("matrix_id") WHERE "status" = 'PUBLISHED';

ALTER TABLE "risk_matrix_versions"
  ADD CONSTRAINT "risk_matrix_versions_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "risk_matrix_versions_definition_check" CHECK (
    jsonb_typeof("definition") = 'object'
  ),
  -- Published by someone at a moment exactly when published or retired; retired exactly
  -- when retired.
  ADD CONSTRAINT "risk_matrix_versions_published_check" CHECK (
    ("status" = 'DRAFT') = ("published_at" IS NULL)
    AND ("published_at" IS NULL) = ("published_by" IS NULL)
  ),
  ADD CONSTRAINT "risk_matrix_versions_retired_check" CHECK (
    ("status" = 'RETIRED') = ("retired_at" IS NOT NULL)
  );

-- A matrix is never deleted and never changes place.
CREATE OR REPLACE FUNCTION risk_matrices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'risk matrices cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.site_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.site_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity and place of a risk matrix are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "risk_matrices_guard"
  BEFORE UPDATE OR DELETE ON "risk_matrices"
  FOR EACH ROW EXECUTE FUNCTION risk_matrices_guard();

-- A version is never deleted and is created as a draft. Only a draft's content changes.
-- The status moves DRAFT -> PUBLISHED -> RETIRED; a retired version never changes. A
-- published version has every cell of its grid set.
CREATE OR REPLACE FUNCTION risk_matrix_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'risk matrix versions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a risk matrix version is created as a draft'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'a retired risk matrix version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.matrix_id, NEW.number, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.matrix_id, OLD.number, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a risk matrix version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.definition IS DISTINCT FROM OLD.definition
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'DRAFT') THEN
    RAISE EXCEPTION 'only a draft risk matrix version can change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PUBLISHED'
     AND (NEW.published_by, NEW.published_at) IS DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
    RAISE EXCEPTION 'the publication of a risk matrix version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
     AND NOT (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED') THEN
    RAISE EXCEPTION 'this change of status of a risk matrix version is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'PUBLISHED'
     AND jsonb_path_exists(NEW.definition, '$.grid[*][*] ? (@ == null)') THEN
    RAISE EXCEPTION 'a published risk matrix version has no open cell'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "risk_matrix_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "risk_matrix_versions"
  FOR EACH ROW EXECUTE FUNCTION risk_matrix_versions_guard();
