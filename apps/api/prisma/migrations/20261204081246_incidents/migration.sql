-- CreateEnum
CREATE TYPE "incident_status" AS ENUM ('DRAFT', 'SUBMITTED');

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "incident_status" NOT NULL DEFAULT 'DRAFT',
    "site_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3),
    "event_type_id" UUID,
    "severity_id" UUID,
    "title" VARCHAR(200),
    "description" TEXT,
    "location_detail" VARCHAR(200),
    "reported_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "incidents_tenant_id_status_site_id_idx" ON "incidents"("tenant_id", "status", "site_id");

-- CreateIndex
CREATE INDEX "incidents_tenant_id_reported_by_idx" ON "incidents"("tenant_id", "reported_by");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_tenant_id_id_key" ON "incidents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_tenant_id_number_key" ON "incidents"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_event_type_id_fkey" FOREIGN KEY ("tenant_id", "event_type_id") REFERENCES "incident_classification_values"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_severity_id_fkey" FOREIGN KEY ("tenant_id", "severity_id") REFERENCES "incident_classification_values"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_reported_by_fkey" FOREIGN KEY ("tenant_id", "reported_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part: integrity rules and Row-Level Security (ADR 0002).
-- ---------------------------------------------------------------------------

ALTER TABLE "incidents"
  ADD CONSTRAINT "incidents_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "incidents_title_check" CHECK ("title" IS NULL OR btrim("title") <> ''),
  ADD CONSTRAINT "incidents_description_check"
    CHECK ("description" IS NULL OR (btrim("description") <> '' AND char_length("description") <= 4000)),
  ADD CONSTRAINT "incidents_location_detail_check"
    CHECK ("location_detail" IS NULL OR btrim("location_detail") <> ''),
  -- A submitted incident has every required field and its submission time; a draft has
  -- no submission time.
  ADD CONSTRAINT "incidents_submission_check" CHECK (
    ("status" = 'DRAFT' AND "submitted_at" IS NULL)
    OR ("status" <> 'DRAFT' AND "submitted_at" IS NOT NULL
        AND "occurred_at" IS NOT NULL AND "event_type_id" IS NOT NULL
        AND "severity_id" IS NOT NULL AND "title" IS NOT NULL AND "description" IS NOT NULL)
  );

-- An incident is never deleted; its identity never changes; once submitted, what was
-- declared stays as declared. Status changes are decided by the state machine of the
-- application, which records each one in the audit log.
CREATE FUNCTION incidents_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'incidents cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.reported_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.number, OLD.reported_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of an incident is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'DRAFT' AND
     (NEW.site_id, NEW.occurred_at, NEW.event_type_id, NEW.severity_id, NEW.title,
      NEW.description, NEW.location_detail, NEW.submitted_at)
     IS DISTINCT FROM
     (OLD.site_id, OLD.occurred_at, OLD.event_type_id, OLD.severity_id, OLD.title,
      OLD.description, OLD.location_detail, OLD.submitted_at) THEN
    RAISE EXCEPTION 'the declaration of a submitted incident is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "incidents_declaration_immutable"
  BEFORE UPDATE OR DELETE ON "incidents"
  FOR EACH ROW EXECUTE FUNCTION incidents_refuse_change();

ALTER TABLE "incidents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incidents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incidents"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
