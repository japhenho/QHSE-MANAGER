-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "incident_status" ADD VALUE 'UNDER_REVIEW';
ALTER TYPE "incident_status" ADD VALUE 'INVESTIGATING';
ALTER TYPE "incident_status" ADD VALUE 'PENDING_CLOSURE';
ALTER TYPE "incident_status" ADD VALUE 'CLOSED';
ALTER TYPE "incident_status" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "incidents" ADD COLUMN     "actual_severity_id" UUID,
ADD COLUMN     "potential_severity_id" UUID,
ADD COLUMN     "qualified_at" TIMESTAMPTZ(3),
ADD COLUMN     "qualified_by" UUID,
ADD COLUMN     "qualified_event_type_id" UUID;

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "incident_self_closure_allowed" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_qualified_event_type_id_fkey" FOREIGN KEY ("tenant_id", "qualified_event_type_id") REFERENCES "incident_classification_values"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_actual_severity_id_fkey" FOREIGN KEY ("tenant_id", "actual_severity_id") REFERENCES "incident_classification_values"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_potential_severity_id_fkey" FOREIGN KEY ("tenant_id", "potential_severity_id") REFERENCES "incident_classification_values"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_qualified_by_fkey" FOREIGN KEY ("tenant_id", "qualified_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part: integrity of the qualification (lot P2-03).
-- The new statuses are compared as text: an enum value added in this transaction
-- cannot be used as such before it commits.
-- ---------------------------------------------------------------------------

ALTER TABLE "incidents"
  -- A qualification is complete (three values, who and when) or absent.
  ADD CONSTRAINT "incidents_qualification_complete_check" CHECK (
    num_nulls("qualified_event_type_id", "actual_severity_id", "potential_severity_id",
              "qualified_by", "qualified_at") IN (0, 5)
  ),
  -- Nothing is qualified before the review; an investigation and a closure need it.
  ADD CONSTRAINT "incidents_qualification_status_check" CHECK (
    ("status"::text NOT IN ('DRAFT', 'SUBMITTED') OR "qualified_at" IS NULL)
    AND ("status"::text NOT IN ('INVESTIGATING', 'PENDING_CLOSURE', 'CLOSED')
         OR "qualified_at" IS NOT NULL)
  );

-- Same rules as before (no deletion, immutable identity, declaration frozen once
-- submitted), plus: the qualification changes only while the incident is under review
-- or investigation.
CREATE OR REPLACE FUNCTION incidents_refuse_change() RETURNS trigger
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
  IF OLD.status::text NOT IN ('UNDER_REVIEW', 'INVESTIGATING') AND
     (NEW.qualified_event_type_id, NEW.actual_severity_id, NEW.potential_severity_id,
      NEW.qualified_by, NEW.qualified_at)
     IS DISTINCT FROM
     (OLD.qualified_event_type_id, OLD.actual_severity_id, OLD.potential_severity_id,
      OLD.qualified_by, OLD.qualified_at) THEN
    RAISE EXCEPTION 'the qualification changes only under review or investigation'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
