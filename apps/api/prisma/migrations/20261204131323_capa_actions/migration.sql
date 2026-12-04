-- CreateEnum
CREATE TYPE "capa_status" AS ENUM ('OPEN', 'IN_PROGRESS');

-- CreateEnum
CREATE TYPE "capa_type" AS ENUM ('CORRECTIVE', 'PREVENTIVE');

-- CreateEnum
CREATE TYPE "capa_priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "capa_source_type" AS ENUM ('INCIDENT');

-- CreateTable
CREATE TABLE "capa_actions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "capa_status" NOT NULL DEFAULT 'OPEN',
    "type" "capa_type" NOT NULL,
    "priority" "capa_priority" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "site_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "source_type" "capa_source_type",
    "source_id" UUID,
    "source_reference" VARCHAR(32),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "capa_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "capa_actions_tenant_id_site_id_due_date_idx" ON "capa_actions"("tenant_id", "site_id", "due_date");

-- CreateIndex
CREATE INDEX "capa_actions_tenant_id_owner_id_idx" ON "capa_actions"("tenant_id", "owner_id");

-- CreateIndex
CREATE INDEX "capa_actions_tenant_id_source_type_source_id_idx" ON "capa_actions"("tenant_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "capa_actions_tenant_id_id_key" ON "capa_actions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "capa_actions_tenant_id_number_key" ON "capa_actions"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "capa_actions" ADD CONSTRAINT "capa_actions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_actions" ADD CONSTRAINT "capa_actions_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_actions" ADD CONSTRAINT "capa_actions_tenant_id_owner_id_fkey" FOREIGN KEY ("tenant_id", "owner_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_actions" ADD CONSTRAINT "capa_actions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-06): isolation and integrity of CAPA actions.
-- ---------------------------------------------------------------------------

ALTER TABLE "capa_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "capa_actions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "capa_actions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "capa_actions"
  -- A source is a type, an identifier and a number, or nothing.
  ADD CONSTRAINT "capa_actions_source_check" CHECK (
    num_nulls("source_type", "source_id", "source_reference") IN (0, 3)
  ),
  ADD CONSTRAINT "capa_actions_title_check" CHECK (length(btrim("title")) > 0),
  -- Started exactly when in progress (the only status after OPEN in this lot).
  ADD CONSTRAINT "capa_actions_started_check" CHECK (
    ("status" = 'OPEN') = ("started_at" IS NULL)
  );

-- Never deleted. Created open. Identity, site and source never change. The status moves
-- only from OPEN to IN_PROGRESS.
CREATE OR REPLACE FUNCTION capa_actions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CAPA actions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' THEN
      RAISE EXCEPTION 'a CAPA action is created open'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.site_id, NEW.source_type, NEW.source_id,
      NEW.source_reference, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.site_id, OLD.source_type, OLD.source_id,
      OLD.source_reference, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity, site and source of a CAPA action are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'OPEN' AND NEW.status = 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'this change of status of a CAPA action is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "capa_actions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "capa_actions"
  FOR EACH ROW EXECUTE FUNCTION capa_actions_guard();
