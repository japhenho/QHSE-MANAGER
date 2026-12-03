
-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('POLICY', 'PROCEDURE', 'WORK_INSTRUCTION', 'FORM', 'OTHER');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "type" "document_type" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "file_id" UUID NOT NULL,
    "change_note" VARCHAR(500),
    "is_current" BOOLEAN NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_sequences" (
    "tenant_id" UUID NOT NULL,
    "sequence_key" VARCHAR(60) NOT NULL,
    "prefix" VARCHAR(10) NOT NULL,
    "padding" INTEGER NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "number_sequences_pkey" PRIMARY KEY ("tenant_id","sequence_key")
);

-- CreateIndex
CREATE INDEX "documents_tenant_id_company_id_idx" ON "documents"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "documents_tenant_id_site_id_idx" ON "documents"("tenant_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_tenant_id_number_key" ON "documents"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "documents_tenant_id_id_key" ON "documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_tenant_id_document_id_version_number_key" ON "document_versions"("tenant_id", "document_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_tenant_id_file_id_key" ON "document_versions"("tenant_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "sites_tenant_id_company_id_id_key" ON "sites"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_tenant_id_id_key" ON "stored_files"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_company_id_site_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "site_id") REFERENCES "sites"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Hand-written part: integrity rules and Row-Level Security (ADR 0002).
-- ---------------------------------------------------------------------------

ALTER TABLE "number_sequences"
  ADD CONSTRAINT "number_sequences_key_format_check" CHECK ("sequence_key" ~ '^[a-z][a-z0-9_-]*(\.[A-Za-z0-9_-]+)*$'),
  ADD CONSTRAINT "number_sequences_prefix_format_check" CHECK ("prefix" ~ '^[A-Z][A-Z0-9]{0,9}$'),
  ADD CONSTRAINT "number_sequences_padding_check" CHECK ("padding" BETWEEN 1 AND 10),
  ADD CONSTRAINT "number_sequences_last_value_check" CHECK ("last_value" >= 0);

-- A number, once handed out, is never handed out again: the counter never goes back.
CREATE FUNCTION number_sequences_refuse_rewind() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'number_sequences rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.last_value < OLD.last_value THEN
    RAISE EXCEPTION 'a number sequence cannot go back' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "number_sequences_monotonic"
  BEFORE UPDATE OR DELETE ON "number_sequences"
  FOR EACH ROW EXECUTE FUNCTION number_sequences_refuse_rewind();

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_number_check" CHECK (length(btrim("number")) > 0),
  ADD CONSTRAINT "documents_title_check" CHECK (length(btrim("title")) >= 2),
  ADD CONSTRAINT "documents_version_check" CHECK ("version" >= 1);

-- The number of a document never changes, and a document is never deleted (archiving only).
CREATE FUNCTION documents_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'documents cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.type, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.type, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a document is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "documents_identity_immutable"
  BEFORE UPDATE OR DELETE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION documents_refuse_change();

ALTER TABLE "document_versions"
  ADD CONSTRAINT "document_versions_number_check" CHECK ("version_number" >= 1);

-- At most one current version per document.
CREATE UNIQUE INDEX "document_versions_one_current_idx"
  ON "document_versions" ("tenant_id", "document_id") WHERE "is_current";

-- A published version is immutable and never deleted. The only change allowed is the
-- current flag going from true to false when a newer version becomes current.
CREATE FUNCTION document_versions_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document versions cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.document_id, NEW.version_number, NEW.file_id,
      NEW.change_note, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.document_id, OLD.version_number, OLD.file_id,
      OLD.change_note, OLD.created_by, OLD.created_at)
     OR (NEW.is_current AND NOT OLD.is_current) THEN
    RAISE EXCEPTION 'a published document version is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "document_versions_immutable"
  BEFORE UPDATE OR DELETE ON "document_versions"
  FOR EACH ROW EXECUTE FUNCTION document_versions_refuse_change();

ALTER TABLE "number_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "number_sequences" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "number_sequences"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "documents"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "document_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "document_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
