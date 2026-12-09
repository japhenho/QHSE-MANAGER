
-- CreateEnum
CREATE TYPE "document_version_status" AS ENUM ('DRAFT', 'IN_REVIEW', 'IN_APPROVAL', 'PUBLISHED', 'ABANDONED');

-- AlterTable
ALTER TABLE "document_versions" ADD COLUMN     "approver_id" UUID,
ADD COLUMN     "published_at" TIMESTAMPTZ(3),
ADD COLUMN     "review_due_on" DATE,
ADD COLUMN     "review_interval_months" INTEGER,
ADD COLUMN     "reviewer_id" UUID,
ADD COLUMN     "status" "document_version_status" NOT NULL DEFAULT 'PUBLISHED',
ADD COLUMN     "status_changed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "document_recipients" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "added_by" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,

    CONSTRAINT "document_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_acknowledgements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_acknowledgements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_recipients_tenant_id_document_id_idx" ON "document_recipients"("tenant_id", "document_id");

-- CreateIndex
CREATE INDEX "document_recipients_tenant_id_user_id_idx" ON "document_recipients"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "document_acknowledgements_tenant_id_user_id_idx" ON "document_acknowledgements"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_acknowledgements_tenant_id_version_id_user_id_key" ON "document_acknowledgements"("tenant_id", "version_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_tenant_id_document_id_id_key" ON "document_versions"("tenant_id", "document_id", "id");

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_reviewer_id_fkey" FOREIGN KEY ("tenant_id", "reviewer_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_approver_id_fkey" FOREIGN KEY ("tenant_id", "approver_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_recipients" ADD CONSTRAINT "document_recipients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_recipients" ADD CONSTRAINT "document_recipients_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_recipients" ADD CONSTRAINT "document_recipients_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_recipients" ADD CONSTRAINT "document_recipients_tenant_id_added_by_fkey" FOREIGN KEY ("tenant_id", "added_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_recipients" ADD CONSTRAINT "document_recipients_tenant_id_removed_by_fkey" FOREIGN KEY ("tenant_id", "removed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_acknowledgements" ADD CONSTRAINT "document_acknowledgements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_acknowledgements" ADD CONSTRAINT "document_acknowledgements_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_acknowledgements" ADD CONSTRAINT "document_acknowledgements_tenant_id_document_id_version_id_fkey" FOREIGN KEY ("tenant_id", "document_id", "version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_acknowledgements" ADD CONSTRAINT "document_acknowledgements_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ hand-written

-- Versions written before the circuit (lot P1-14) were published when added.
ALTER TABLE "document_versions" DISABLE TRIGGER "document_versions_immutable";
UPDATE "document_versions" SET "published_at" = "created_at", "status_changed_at" = "created_at";
ALTER TABLE "document_versions" ENABLE TRIGGER "document_versions_immutable";
ALTER TABLE "document_versions" ALTER COLUMN "status" SET DEFAULT 'DRAFT';

ALTER TABLE "document_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_recipients" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "document_recipients"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "document_acknowledgements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_acknowledgements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "document_acknowledgements"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ------------------------------------------------------------------ integrity

ALTER TABLE "document_versions"
  -- Only a published version may be current.
  ADD CONSTRAINT "document_versions_current_check" CHECK (NOT "is_current" OR "status" = 'PUBLISHED'),
  ADD CONSTRAINT "document_versions_published_check"
    CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL),
  ADD CONSTRAINT "document_versions_interval_check"
    CHECK ("review_interval_months" IS NULL OR "review_interval_months" BETWEEN 1 AND 60);

-- At most one version in its circuit per document.
CREATE UNIQUE INDEX "document_versions_one_working_idx"
  ON "document_versions" ("tenant_id", "document_id")
  WHERE "status" IN ('DRAFT', 'IN_REVIEW', 'IN_APPROVAL');

-- The content of a version never changes and a version is never deleted. Its status moves
-- along the circuit only; leaving the draft names a reviewer and an approver, two people,
-- neither the author; a published or abandoned version is frozen, except its current flag
-- going from true to false when a newer version is published.
CREATE OR REPLACE FUNCTION document_versions_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document versions cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."is_current" OR NEW."reviewer_id" IS NOT NULL
       OR NEW."approver_id" IS NOT NULL OR NEW."published_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a document version starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."tenant_id", NEW."document_id", NEW."version_number", NEW."file_id",
      NEW."change_note", NEW."created_by", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."tenant_id", OLD."document_id", OLD."version_number", OLD."file_id",
      OLD."change_note", OLD."created_by", OLD."created_at") THEN
    RAISE EXCEPTION 'the content of a document version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" IN ('PUBLISHED', 'ABANDONED') THEN
    IF NEW."status" <> OLD."status"
       OR (NEW."reviewer_id", NEW."approver_id", NEW."review_interval_months",
           NEW."status_changed_at", NEW."published_at", NEW."review_due_on")
          IS DISTINCT FROM
          (OLD."reviewer_id", OLD."approver_id", OLD."review_interval_months",
           OLD."status_changed_at", OLD."published_at", OLD."review_due_on")
       OR (NEW."is_current" AND NOT OLD."is_current") THEN
      RAISE EXCEPTION 'a published or abandoned document version is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."status" <> OLD."status" AND (OLD."status", NEW."status") NOT IN (
    ('DRAFT', 'IN_REVIEW'), ('DRAFT', 'ABANDONED'), ('IN_REVIEW', 'IN_APPROVAL'),
    ('IN_REVIEW', 'DRAFT'), ('IN_APPROVAL', 'PUBLISHED'), ('IN_APPROVAL', 'DRAFT')
  ) THEN
    RAISE EXCEPTION 'this step of the document circuit is not allowed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (OLD."status" = 'DRAFT' AND NEW."status" = 'IN_REVIEW')
     AND (NEW."reviewer_id", NEW."approver_id", NEW."review_interval_months")
         IS DISTINCT FROM (OLD."reviewer_id", OLD."approver_id", OLD."review_interval_months") THEN
    RAISE EXCEPTION 'the reviewer and the approver are named at submission only'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IN ('IN_REVIEW', 'IN_APPROVAL', 'PUBLISHED') AND (
       NEW."reviewer_id" IS NULL OR NEW."approver_id" IS NULL
       OR NEW."reviewer_id" = NEW."approver_id"
       OR NEW."reviewer_id" = NEW."created_by" OR NEW."approver_id" = NEW."created_by"
     ) THEN
    RAISE EXCEPTION 'the reviewer and the approver are two people, neither the author'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."is_current" AND NOT OLD."is_current" AND NEW."status" <> 'PUBLISHED' THEN
    RAISE EXCEPTION 'only a published version becomes current' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'PUBLISHED' AND (NEW."published_at" IS NOT NULL
       OR NEW."review_due_on" IS NOT NULL) THEN
    RAISE EXCEPTION 'only a published version has a publication' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER "document_versions_immutable" ON "document_versions";
CREATE TRIGGER "document_versions_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "document_versions"
  FOR EACH ROW EXECUTE FUNCTION document_versions_refuse_change();

-- An archived document takes no step of its circuit.
CREATE OR REPLACE FUNCTION document_versions_document_active() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "documents" d
     WHERE d."tenant_id" = NEW."tenant_id" AND d."id" = NEW."document_id"
       AND d."archived_at" IS NOT NULL
  ) AND (TG_OP = 'INSERT' OR NEW."status" <> OLD."status") THEN
    RAISE EXCEPTION 'an archived document takes no new version nor step'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "document_versions_document_active"
  BEFORE INSERT OR UPDATE ON "document_versions"
  FOR EACH ROW EXECUTE FUNCTION document_versions_document_active();

-- A recipient is added once (one active row per document and account) and removed once,
-- logically.
CREATE UNIQUE INDEX "document_recipients_one_active_idx"
  ON "document_recipients" ("tenant_id", "document_id", "user_id") WHERE "removed_at" IS NULL;
ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_removal_check" CHECK (
    ("removed_at" IS NULL) = ("removed_by" IS NULL)
  );

CREATE OR REPLACE FUNCTION document_recipients_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a recipient is never deleted: remove it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a recipient starts active' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."removed_at" IS NOT NULL
     OR (NEW."id", NEW."tenant_id", NEW."document_id", NEW."user_id", NEW."added_by", NEW."added_at")
        IS DISTINCT FROM
        (OLD."id", OLD."tenant_id", OLD."document_id", OLD."user_id", OLD."added_by", OLD."added_at") THEN
    RAISE EXCEPTION 'a recipient is only removed, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "document_recipients_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "document_recipients"
  FOR EACH ROW EXECUTE FUNCTION document_recipients_guard();

-- An acknowledgement is written once, by an active recipient, about the current version.
CREATE OR REPLACE FUNCTION document_acknowledgements_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an acknowledgement is never changed nor deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "document_versions" v
     WHERE v."tenant_id" = NEW."tenant_id" AND v."id" = NEW."version_id"
       AND v."document_id" = NEW."document_id" AND v."is_current"
  ) THEN
    RAISE EXCEPTION 'only the current version is acknowledged' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "document_recipients" r
     WHERE r."tenant_id" = NEW."tenant_id" AND r."document_id" = NEW."document_id"
       AND r."user_id" = NEW."user_id" AND r."removed_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'only a recipient acknowledges a document' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "document_acknowledgements_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "document_acknowledgements"
  FOR EACH ROW EXECUTE FUNCTION document_acknowledgements_guard();
