-- CreateEnum
CREATE TYPE "inspection_status" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'INSPECTION_FINDING';

-- CreateTable
CREATE TABLE "inspections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "inspection_status" NOT NULL DEFAULT 'PLANNED',
    "site_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "checklist_version_id" UUID,
    "inspector_id" UUID NOT NULL,
    "planned_date" DATE NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_answers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "point_id" UUID NOT NULL,
    "answer" JSONB NOT NULL,
    "comment" VARCHAR(1000),
    "answered_by" UUID NOT NULL,
    "answered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "inspection_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_findings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "point_id" UUID NOT NULL,
    "section_rank" INTEGER NOT NULL,
    "point_rank" INTEGER NOT NULL,
    "labels" JSONB NOT NULL,
    "comment" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_photos" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "point_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "original_size_bytes" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "inspection_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inspections_tenant_id_site_id_planned_date_idx" ON "inspections"("tenant_id", "site_id", "planned_date");

-- CreateIndex
CREATE INDEX "inspections_tenant_id_inspector_id_idx" ON "inspections"("tenant_id", "inspector_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspections_tenant_id_id_key" ON "inspections"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inspections_tenant_id_number_key" ON "inspections"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_answers_inspection_id_point_id_key" ON "inspection_answers"("inspection_id", "point_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_findings_tenant_id_id_key" ON "inspection_findings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_findings_inspection_id_rank_key" ON "inspection_findings"("inspection_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_findings_inspection_id_point_id_key" ON "inspection_findings"("inspection_id", "point_id");

-- CreateIndex
CREATE INDEX "inspection_photos_tenant_id_inspection_id_created_at_idx" ON "inspection_photos"("tenant_id", "inspection_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_photos_tenant_id_file_id_key" ON "inspection_photos"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_template_id_fkey" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "checklist_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_checklist_version_id_fkey" FOREIGN KEY ("tenant_id", "checklist_version_id") REFERENCES "checklist_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_inspector_id_fkey" FOREIGN KEY ("tenant_id", "inspector_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_tenant_id_inspection_id_fkey" FOREIGN KEY ("tenant_id", "inspection_id") REFERENCES "inspections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_tenant_id_answered_by_fkey" FOREIGN KEY ("tenant_id", "answered_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_tenant_id_inspection_id_fkey" FOREIGN KEY ("tenant_id", "inspection_id") REFERENCES "inspections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_tenant_id_inspection_id_fkey" FOREIGN KEY ("tenant_id", "inspection_id") REFERENCES "inspections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- Row-Level Security

ALTER TABLE "inspections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspections" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "inspections"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "inspection_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "inspection_answers"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "inspection_findings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_findings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "inspection_findings"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "inspection_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "inspection_photos"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "inspections"
  ADD CONSTRAINT "inspections_started_check" CHECK (
    ("started_at" IS NULL) = ("checklist_version_id" IS NULL)
    AND ("status" <> 'PLANNED' OR "started_at" IS NULL)
    AND ("status" NOT IN ('IN_PROGRESS', 'COMPLETED', 'CLOSED') OR "started_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "inspections_completed_check" CHECK (
    ("status" IN ('COMPLETED', 'CLOSED')) = ("completed_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "inspections_closed_check" CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL)),
  ADD CONSTRAINT "inspections_cancelled_check" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
  );

ALTER TABLE "inspection_answers"
  ADD CONSTRAINT "inspection_answers_answer_check" CHECK (
    jsonb_typeof("answer") = 'object' AND "answer" ->> 'type' IN ('CONFORMITY', 'NUMBER', 'TEXT')
  );

ALTER TABLE "inspection_findings"
  ADD CONSTRAINT "inspection_findings_rank_check" CHECK (
    "rank" >= 1 AND "section_rank" >= 1 AND "point_rank" >= 1
  );

-- What still prevents completing an inspection, counted from its frozen version: required
-- points without answer, and answered points asking for a photo that have none (a "not
-- applicable" answer asks for none). Mirrors `inspectionBlockers` (packages/shared).
CREATE OR REPLACE FUNCTION inspection_blocker_count(inspection uuid, checklist_version uuid)
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(*)::integer
    FROM checklist_template_versions v,
         jsonb_path_query(v.definition, '$.sections[*].points[*]') AS point
         LEFT JOIN inspection_answers a
                ON a.inspection_id = inspection AND a.point_id = (point ->> 'id')::uuid
   WHERE v.id = checklist_version
     AND (
       (a.id IS NULL AND (point ->> 'required')::boolean)
       OR (a.id IS NOT NULL
           AND (point ->> 'photoRequired')::boolean
           AND NOT (a.answer ->> 'type' = 'CONFORMITY' AND a.answer ->> 'value' = 'NOT_APPLICABLE')
           AND NOT EXISTS (SELECT 1 FROM inspection_photos p
                            WHERE p.inspection_id = inspection
                              AND p.point_id = a.point_id
                              AND p.archived_at IS NULL))
     );
$$;

-- An inspection is never deleted and is created planned. Its identity never changes; its
-- version is frozen once, when it starts, from a published version of its own template.
-- The status follows the workflow; the inspector and the day change only while planned;
-- completing it needs no blocker.
CREATE OR REPLACE FUNCTION inspections_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inspections cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PLANNED' THEN
      RAISE EXCEPTION 'an inspection is created planned' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.site_id, NEW.template_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.site_id, OLD.template_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of an inspection is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.checklist_version_id IS NOT NULL
     AND NEW.checklist_version_id IS DISTINCT FROM OLD.checklist_version_id THEN
    RAISE EXCEPTION 'the checklist version of an inspection is frozen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.checklist_version_id IS NULL AND NEW.checklist_version_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM checklist_template_versions v
                      WHERE v.id = NEW.checklist_version_id
                        AND v.template_id = NEW.template_id
                        AND v.status = 'PUBLISHED') THEN
    RAISE EXCEPTION 'an inspection answers a published version of its template'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.inspector_id, NEW.planned_date) IS DISTINCT FROM (OLD.inspector_id, OLD.planned_date)
     AND OLD.status <> 'PLANNED' THEN
    RAISE EXCEPTION 'only a planned inspection changes inspector or day'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('CLOSED', 'CANCELLED') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a closed or cancelled inspection is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'PLANNED' AND NEW.status IN ('IN_PROGRESS', 'CANCELLED'))
     AND NOT (OLD.status = 'IN_PROGRESS' AND NEW.status IN ('COMPLETED', 'CANCELLED'))
     AND NOT (OLD.status = 'COMPLETED' AND NEW.status = 'CLOSED') THEN
    RAISE EXCEPTION 'this change of status of an inspection is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'COMPLETED' AND OLD.status = 'IN_PROGRESS'
     AND inspection_blocker_count(NEW.id, NEW.checklist_version_id) > 0 THEN
    RAISE EXCEPTION 'an inspection is completed once every required point is answered'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "inspections_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "inspections"
  FOR EACH ROW EXECUTE FUNCTION inspections_guard();

-- An answer is never deleted, keeps its identity, and changes only while its inspection is
-- in progress, for a point of the frozen version.
CREATE OR REPLACE FUNCTION inspection_answers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inspection answers cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.id, NEW.tenant_id, NEW.inspection_id, NEW.point_id)
         IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.inspection_id, OLD.point_id) THEN
    RAISE EXCEPTION 'the identity of an inspection answer is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM inspections i
      JOIN checklist_template_versions v ON v.id = i.checklist_version_id
     WHERE i.id = NEW.inspection_id
       AND i.status = 'IN_PROGRESS'
       AND jsonb_path_exists(v.definition, '$.sections[*].points[*] ? (@.id == $id)',
                             jsonb_build_object('id', NEW.point_id::text))
  ) THEN
    RAISE EXCEPTION 'an inspection is answered while in progress, point by point'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "inspection_answers_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "inspection_answers"
  FOR EACH ROW EXECUTE FUNCTION inspection_answers_guard();

-- A finding is recorded when its inspection is completed, and never changes afterwards.
CREATE OR REPLACE FUNCTION inspection_findings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'inspection findings are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM inspections i
                  WHERE i.id = NEW.inspection_id AND i.status = 'COMPLETED') THEN
    RAISE EXCEPTION 'findings are recorded when the inspection is completed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "inspection_findings_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "inspection_findings"
  FOR EACH ROW EXECUTE FUNCTION inspection_findings_guard();

-- A photo is never deleted. It is added, or removed (once, logically), only while its
-- inspection is in progress; nothing else of it changes.
CREATE OR REPLACE FUNCTION inspection_photos_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inspection photos cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.inspection_id, NEW.point_id, NEW.file_id,
        NEW.original_size_bytes, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.inspection_id, OLD.point_id, OLD.file_id,
        OLD.original_size_bytes, OLD.created_by, OLD.created_at)
       OR OLD.archived_at IS NOT NULL
       OR NEW.archived_at IS NULL OR NEW.archived_by IS NULL THEN
      RAISE EXCEPTION 'an inspection photo is only removed, once'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM inspections i
                  WHERE i.id = NEW.inspection_id AND i.status = 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'the photos of an inspection change while it is in progress'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "inspection_photos_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "inspection_photos"
  FOR EACH ROW EXECUTE FUNCTION inspection_photos_guard();
