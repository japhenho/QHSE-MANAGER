-- CreateTable
CREATE TABLE "incident_attachments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "caption" VARCHAR(200),
    "original_size_bytes" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "incident_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "incident_attachments_tenant_id_incident_id_created_at_idx" ON "incident_attachments"("tenant_id", "incident_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "incident_attachments_tenant_id_file_id_key" ON "incident_attachments"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_tenant_id_incident_id_fkey" FOREIGN KEY ("tenant_id", "incident_id") REFERENCES "incidents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-04): isolation and integrity of incident attachments.
-- ---------------------------------------------------------------------------

ALTER TABLE "incident_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_attachments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_attachments"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "incident_attachments"
  -- Removed by someone at some time, or not removed.
  ADD CONSTRAINT "incident_attachments_archive_check" CHECK (
    num_nulls("archived_at", "archived_by") IN (0, 2)
  ),
  ADD CONSTRAINT "incident_attachments_original_size_check" CHECK (
    "original_size_bytes" IS NULL OR "original_size_bytes" > 0
  );

-- Never deleted; nothing changes but a single removal; nothing is added or removed once
-- the incident is closed or rejected. The incident row is locked (FOR SHARE) so that a
-- concurrent closure waits for this change, or this change sees the closure.
CREATE OR REPLACE FUNCTION incident_attachments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  incident_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'incident attachments cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'an incident attachment is added active'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.incident_id, NEW.file_id, NEW.caption,
        NEW.original_size_bytes, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.incident_id, OLD.file_id, OLD.caption,
        OLD.original_size_bytes, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'an incident attachment is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'a removed incident attachment stays removed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  SELECT status::text INTO incident_status FROM incidents
    WHERE tenant_id = NEW.tenant_id AND id = NEW.incident_id
    FOR SHARE;
  IF incident_status IN ('CLOSED', 'REJECTED') THEN
    RAISE EXCEPTION 'the attachments of a closed or rejected incident are frozen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "incident_attachments_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "incident_attachments"
  FOR EACH ROW EXECUTE FUNCTION incident_attachments_guard();
