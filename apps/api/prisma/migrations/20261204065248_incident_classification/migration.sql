-- CreateEnum
CREATE TYPE "incident_classification_kind" AS ENUM ('EVENT_TYPE', 'SEVERITY');

-- CreateTable
CREATE TABLE "incident_classification_values" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" "incident_classification_kind" NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "labels" JSONB NOT NULL,
    "rank" INTEGER NOT NULL,
    "site_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deactivated_at" TIMESTAMPTZ(3),
    "deactivated_by" UUID,

    CONSTRAINT "incident_classification_values_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "incident_classification_values_tenant_id_kind_site_id_idx" ON "incident_classification_values"("tenant_id", "kind", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "incident_classification_values_tenant_id_id_key" ON "incident_classification_values"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "incident_classification_values" ADD CONSTRAINT "incident_classification_values_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_classification_values" ADD CONSTRAINT "incident_classification_values_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_classification_values" ADD CONSTRAINT "incident_classification_values_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Hand-written part: integrity rules and Row-Level Security (ADR 0002).
-- ---------------------------------------------------------------------------

ALTER TABLE "incident_classification_values"
  ADD CONSTRAINT "incident_classification_values_code_format_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  ADD CONSTRAINT "incident_classification_values_labels_check"
    CHECK (jsonb_typeof("labels") = 'object'),
  ADD CONSTRAINT "incident_classification_values_rank_check" CHECK ("rank" BETWEEN 1 AND 999),
  ADD CONSTRAINT "incident_classification_values_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "incident_classification_values_deactivation_check"
    CHECK (("deactivated_at" IS NULL) = ("deactivated_by" IS NULL));

-- One value per kind and code for the whole tenant, and one per kind and code per site.
CREATE UNIQUE INDEX "incident_classification_values_tenant_code_key"
  ON "incident_classification_values" ("tenant_id", "kind", "code") WHERE "site_id" IS NULL;
CREATE UNIQUE INDEX "incident_classification_values_site_code_key"
  ON "incident_classification_values" ("tenant_id", "site_id", "kind", "code")
  WHERE "site_id" IS NOT NULL;

-- A value is never deleted, and what identifies it (kind, code, level) never changes:
-- records that use it keep their meaning. Only labels, rank and active state change.
CREATE FUNCTION incident_classification_values_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'incident classification values cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.kind, NEW.code, NEW.site_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.kind, OLD.code, OLD.site_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of an incident classification value is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "incident_classification_values_identity_immutable"
  BEFORE UPDATE OR DELETE ON "incident_classification_values"
  FOR EACH ROW EXECUTE FUNCTION incident_classification_values_refuse_change();

ALTER TABLE "incident_classification_values" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_classification_values" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_classification_values"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
