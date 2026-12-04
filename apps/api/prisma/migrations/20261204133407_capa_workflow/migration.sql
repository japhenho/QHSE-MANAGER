-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "capa_status" ADD VALUE 'COMPLETED';
ALTER TYPE "capa_status" ADD VALUE 'VERIFIED';
ALTER TYPE "capa_status" ADD VALUE 'CLOSED';
ALTER TYPE "capa_status" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "capa_actions" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_by" UUID;

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "capa_closure_without_evidence_allowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "capa_closure_without_verification_allowed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "capa_evidence" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "capa_action_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "caption" VARCHAR(200),
    "original_size_bytes" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "capa_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "capa_evidence_tenant_id_capa_action_id_created_at_idx" ON "capa_evidence"("tenant_id", "capa_action_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "capa_evidence_tenant_id_file_id_key" ON "capa_evidence"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "capa_actions" ADD CONSTRAINT "capa_actions_tenant_id_verified_by_fkey" FOREIGN KEY ("tenant_id", "verified_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_evidence" ADD CONSTRAINT "capa_evidence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_evidence" ADD CONSTRAINT "capa_evidence_tenant_id_capa_action_id_fkey" FOREIGN KEY ("tenant_id", "capa_action_id") REFERENCES "capa_actions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_evidence" ADD CONSTRAINT "capa_evidence_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_evidence" ADD CONSTRAINT "capa_evidence_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capa_evidence" ADD CONSTRAINT "capa_evidence_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-07): CAPA workflow, closure rules and evidence.
-- The new statuses are compared as text: a value added to an enum cannot be used in
-- the transaction that adds it.
-- ---------------------------------------------------------------------------

ALTER TABLE "capa_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "capa_evidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "capa_evidence"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "capa_evidence"
  ADD CONSTRAINT "capa_evidence_archive_check" CHECK (
    num_nulls("archived_at", "archived_by") IN (0, 2)
  ),
  ADD CONSTRAINT "capa_evidence_original_size_check" CHECK (
    "original_size_bytes" IS NULL OR "original_size_bytes" > 0
  );

ALTER TABLE "capa_actions" DROP CONSTRAINT "capa_actions_started_check";
ALTER TABLE "capa_actions"
  -- Never started while open; started in any status that follows work.
  ADD CONSTRAINT "capa_actions_started_check" CHECK (
    CASE "status"::text
      WHEN 'OPEN' THEN "started_at" IS NULL
      WHEN 'CANCELLED' THEN TRUE
      ELSE "started_at" IS NOT NULL
    END
  ),
  -- Completed exactly from completion on (a cancelled action keeps what it had).
  ADD CONSTRAINT "capa_actions_completed_check" CHECK (
    CASE "status"::text
      WHEN 'OPEN' THEN "completed_at" IS NULL
      WHEN 'IN_PROGRESS' THEN "completed_at" IS NULL
      WHEN 'CANCELLED' THEN TRUE
      ELSE "completed_at" IS NOT NULL
    END
  ),
  -- A verification is someone at some time, and only on a verified or closed action.
  ADD CONSTRAINT "capa_actions_verification_check" CHECK (
    num_nulls("verified_by", "verified_at") IN (0, 2)
    AND ("verified_by" IS NULL OR "status"::text IN ('VERIFIED', 'CLOSED'))
    AND ("status"::text <> 'VERIFIED' OR "verified_by" IS NOT NULL)
  ),
  -- Master prompt 5.3: the verifier is never the owner, whatever the site says.
  ADD CONSTRAINT "capa_actions_verifier_check" CHECK ("verified_by" <> "owner_id"),
  ADD CONSTRAINT "capa_actions_closed_check" CHECK (
    ("status"::text = 'CLOSED') = ("closed_at" IS NOT NULL)
  );

-- Never deleted. Created open. Identity, site and source never change. The status moves
-- only along the workflow of `src/capa/capa.workflow.ts`. Content, owner and due date
-- change only while open or in progress. A critical action of a strict site is neither
-- completed nor closed without active evidence, nor closed without a verification.
CREATE OR REPLACE FUNCTION capa_actions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  move text;
  rules record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CAPA actions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'OPEN' THEN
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
  IF OLD.status::text NOT IN ('OPEN', 'IN_PROGRESS')
     AND (NEW.type, NEW.priority, NEW.title, NEW.description, NEW.owner_id, NEW.due_date)
         IS DISTINCT FROM
         (OLD.type, OLD.priority, OLD.title, OLD.description, OLD.owner_id, OLD.due_date) THEN
    RAISE EXCEPTION 'a CAPA action changes only while open or in progress'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    move := OLD.status::text || '>' || NEW.status::text;
    IF move NOT IN (
      'OPEN>IN_PROGRESS', 'IN_PROGRESS>COMPLETED', 'COMPLETED>VERIFIED',
      'COMPLETED>IN_PROGRESS', 'COMPLETED>CLOSED', 'VERIFIED>CLOSED',
      'OPEN>CANCELLED', 'IN_PROGRESS>CANCELLED', 'COMPLETED>CANCELLED',
      'CLOSED>IN_PROGRESS', 'CANCELLED>OPEN'
    ) THEN
      RAISE EXCEPTION 'this change of status of a CAPA action is not allowed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.priority::text = 'CRITICAL' AND NEW.status::text IN ('COMPLETED', 'CLOSED') THEN
      SELECT capa_closure_without_evidence_allowed AS evidence_relaxed,
             capa_closure_without_verification_allowed AS verification_relaxed
        INTO rules
        FROM sites WHERE tenant_id = NEW.tenant_id AND id = NEW.site_id;
      IF NOT rules.evidence_relaxed AND NOT EXISTS (
        SELECT 1 FROM capa_evidence
          WHERE tenant_id = NEW.tenant_id AND capa_action_id = NEW.id
            AND archived_at IS NULL
      ) THEN
        RAISE EXCEPTION 'a critical CAPA action needs evidence here'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NEW.status::text = 'CLOSED' AND NOT rules.verification_relaxed
         AND NEW.verified_by IS NULL THEN
        RAISE EXCEPTION 'a critical CAPA action needs a verification of effectiveness here'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Never deleted; nothing changes but a single removal; nothing is added or removed once
-- the action is completed. The action row is locked (FOR SHARE) so that a concurrent
-- completion waits for this change, or this change sees the completion.
CREATE OR REPLACE FUNCTION capa_evidence_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  action_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CAPA evidence cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'CAPA evidence is added active'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.capa_action_id, NEW.file_id, NEW.caption,
        NEW.original_size_bytes, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.capa_action_id, OLD.file_id, OLD.caption,
        OLD.original_size_bytes, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'CAPA evidence is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'removed CAPA evidence stays removed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  SELECT status::text INTO action_status FROM capa_actions
    WHERE tenant_id = NEW.tenant_id AND id = NEW.capa_action_id
    FOR SHARE;
  IF action_status NOT IN ('OPEN', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'the evidence of a completed CAPA action is frozen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "capa_evidence_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "capa_evidence"
  FOR EACH ROW EXECUTE FUNCTION capa_evidence_guard();
