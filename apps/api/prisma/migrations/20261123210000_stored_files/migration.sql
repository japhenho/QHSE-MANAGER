-- CreateEnum
CREATE TYPE "file_scan_status" AS ENUM ('NOT_SCANNED', 'CLEAN');

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" VARCHAR(200) NOT NULL,
    "media_type" VARCHAR(127) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "scan_status" "file_scan_status" NOT NULL DEFAULT 'NOT_SCANNED',
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE INDEX "stored_files_tenant_id_created_at_idx" ON "stored_files"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_tenant_id_uploaded_by_fkey" FOREIGN KEY ("tenant_id", "uploaded_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Hand-written part: integrity rules and Row-Level Security (ADR 0002).
-- ---------------------------------------------------------------------------

ALTER TABLE "stored_files"
  -- The object key always lives under the prefix of the tenant that owns the row.
  ADD CONSTRAINT "stored_files_key_prefix_check"
    CHECK (starts_with("storage_key", 'tenants/' || "tenant_id"::text || '/files/')),
  ADD CONSTRAINT "stored_files_sha256_format_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "stored_files_size_check" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "stored_files_name_check" CHECK (length(btrim("original_name")) > 0);

-- What was stored is never rewritten nor removed: a stored file is immutable. Only the
-- antivirus verdict may change, from NOT_SCANNED to CLEAN.
CREATE FUNCTION stored_files_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stored_files rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.storage_key, NEW.original_name, NEW.media_type,
      NEW.size_bytes, NEW.sha256, NEW.uploaded_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.storage_key, OLD.original_name, OLD.media_type,
      OLD.size_bytes, OLD.sha256, OLD.uploaded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'stored_files content is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "stored_files_immutable"
  BEFORE UPDATE OR DELETE ON "stored_files"
  FOR EACH ROW EXECUTE FUNCTION stored_files_refuse_change();

ALTER TABLE "stored_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stored_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "stored_files"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
