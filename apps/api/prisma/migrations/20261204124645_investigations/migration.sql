-- CreateEnum
CREATE TYPE "investigation_status" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'APPROVED');

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "investigation_self_approval_allowed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "investigations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "investigation_status" NOT NULL DEFAULT 'IN_PROGRESS',
    "incident_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "timeline" JSONB NOT NULL DEFAULT '[]',
    "immediate_causes" JSONB NOT NULL DEFAULT '[]',
    "root_causes" JSONB NOT NULL DEFAULT '[]',
    "conclusions" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "approved_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "investigations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investigation_members" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "investigation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "added_by" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,

    CONSTRAINT "investigation_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "investigations_tenant_id_lead_id_idx" ON "investigations"("tenant_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "investigations_tenant_id_id_key" ON "investigations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "investigations_tenant_id_number_key" ON "investigations"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "investigations_tenant_id_incident_id_key" ON "investigations"("tenant_id", "incident_id");

-- CreateIndex
CREATE INDEX "investigation_members_tenant_id_investigation_id_idx" ON "investigation_members"("tenant_id", "investigation_id");

-- CreateIndex
CREATE INDEX "investigation_members_tenant_id_user_id_idx" ON "investigation_members"("tenant_id", "user_id");

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_incident_id_fkey" FOREIGN KEY ("tenant_id", "incident_id") REFERENCES "incidents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_approved_by_fkey" FOREIGN KEY ("tenant_id", "approved_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_investigation_id_fkey" FOREIGN KEY ("tenant_id", "investigation_id") REFERENCES "investigations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_added_by_fkey" FOREIGN KEY ("tenant_id", "added_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_removed_by_fkey" FOREIGN KEY ("tenant_id", "removed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-05): isolation and integrity of investigations.
-- ---------------------------------------------------------------------------

ALTER TABLE "investigations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "investigations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "investigations"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "investigation_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "investigation_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "investigation_members"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "investigations"
  -- Approved by someone at some time exactly when approved.
  ADD CONSTRAINT "investigations_approval_check" CHECK (
    ("status" = 'APPROVED') = ("approved_at" IS NOT NULL)
    AND num_nulls("approved_at", "approved_by") IN (0, 2)
  ),
  ADD CONSTRAINT "investigations_content_check" CHECK (
    jsonb_typeof("timeline") = 'array'
    AND jsonb_typeof("immediate_causes") = 'array'
    AND jsonb_typeof("root_causes") = 'array'
  );

ALTER TABLE "investigation_members"
  ADD CONSTRAINT "investigation_members_removal_check" CHECK (
    num_nulls("removed_at", "removed_by") IN (0, 2)
  );

-- A user is an active member of an investigation at most once.
CREATE UNIQUE INDEX "investigation_members_active_key"
  ON "investigation_members" ("tenant_id", "investigation_id", "user_id")
  WHERE "removed_at" IS NULL;

-- Never deleted. Opened in progress, on an incident under investigation. Identity never
-- changes; the team (lead) and the content change only in progress; a status change
-- carries no other change; an approved investigation is returned only while its
-- incident is still under investigation.
CREATE OR REPLACE FUNCTION investigations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  incident_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'investigations cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT status::text INTO incident_status FROM incidents
    WHERE tenant_id = NEW.tenant_id AND id = NEW.incident_id;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'IN_PROGRESS' THEN
      RAISE EXCEPTION 'an investigation is opened in progress'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF incident_status IS DISTINCT FROM 'INVESTIGATING' THEN
      RAISE EXCEPTION 'an investigation is opened on an incident under investigation'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.incident_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.incident_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of an investigation is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.status <> 'IN_PROGRESS' OR OLD.status <> 'IN_PROGRESS')
     AND (NEW.lead_id, NEW.timeline, NEW.immediate_causes, NEW.root_causes, NEW.conclusions)
         IS DISTINCT FROM
         (OLD.lead_id, OLD.timeline, OLD.immediate_causes, OLD.root_causes, OLD.conclusions) THEN
    RAISE EXCEPTION 'an investigation changes only in progress'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status = 'APPROVED' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'an approved investigation is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status <> 'APPROVED'
     AND incident_status IS DISTINCT FROM 'INVESTIGATING' THEN
    RAISE EXCEPTION 'an investigation is returned only while its incident is investigated'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "investigations_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "investigations"
  FOR EACH ROW EXECUTE FUNCTION investigations_guard();

-- Never deleted; nothing changes but a single removal; the team changes only while the
-- investigation is in progress.
CREATE OR REPLACE FUNCTION investigation_members_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  investigation_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'investigation members cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'an investigation member is added active'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.investigation_id, NEW.user_id, NEW.added_by, NEW.added_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.investigation_id, OLD.user_id, OLD.added_by, OLD.added_at) THEN
      RAISE EXCEPTION 'an investigation member is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a removed investigation member stays removed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  SELECT status::text INTO investigation_status FROM investigations
    WHERE tenant_id = NEW.tenant_id AND id = NEW.investigation_id;
  IF investigation_status IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'the team of an investigation changes only in progress'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "investigation_members_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "investigation_members"
  FOR EACH ROW EXECUTE FUNCTION investigation_members_guard();

-- An incident under investigation goes to pending closure only with its investigation
-- approved. The investigation row is locked (FOR SHARE): a concurrent return waits for
-- this change, or this change sees the return.
CREATE OR REPLACE FUNCTION incidents_investigation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM investigations
      WHERE tenant_id = NEW.tenant_id AND incident_id = NEW.id AND status = 'APPROVED'
      FOR SHARE
  ) THEN
    RAISE EXCEPTION 'an investigated incident awaits its approved investigation'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "incidents_investigation_guard"
  BEFORE UPDATE OF "status" ON "incidents"
  FOR EACH ROW
  WHEN (OLD.status = 'INVESTIGATING' AND NEW.status = 'PENDING_CLOSURE')
  EXECUTE FUNCTION incidents_investigation_guard();
