-- AlterTable
ALTER TABLE "qualifications" ADD COLUMN     "training_session_id" UUID;

-- CreateTable
CREATE TABLE "training_courses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "qualification_type_id" UUID,
    "validity_months" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "training_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "course_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "trainer" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "validated_at" TIMESTAMPTZ(3),
    "validated_by" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" UUID,
    "cancellation_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "training_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_participants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "attendance" TEXT,
    "result" TEXT,
    "qualification_id" UUID,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "training_participants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "training_courses_tenant_id_id_key" ON "training_courses"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_courses_tenant_id_code_key" ON "training_courses"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "training_sessions_tenant_id_site_id_starts_on_idx" ON "training_sessions"("tenant_id", "site_id", "starts_on");

-- CreateIndex
CREATE UNIQUE INDEX "training_sessions_tenant_id_id_key" ON "training_sessions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_sessions_tenant_id_number_key" ON "training_sessions"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "training_participants_tenant_id_id_key" ON "training_participants"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_participants_session_id_person_id_key" ON "training_participants"("session_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "training_participants_tenant_id_qualification_id_key" ON "training_participants"("tenant_id", "qualification_id");

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_training_session_id_fkey" FOREIGN KEY ("tenant_id", "training_session_id") REFERENCES "training_sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_tenant_id_qualification_type_id_fkey" FOREIGN KEY ("tenant_id", "qualification_type_id") REFERENCES "qualification_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_course_id_fkey" FOREIGN KEY ("tenant_id", "course_id") REFERENCES "training_courses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_validated_by_fkey" FOREIGN KEY ("tenant_id", "validated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_cancelled_by_fkey" FOREIGN KEY ("tenant_id", "cancelled_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_session_id_fkey" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "training_sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_person_id_fkey" FOREIGN KEY ("tenant_id", "person_id") REFERENCES "people"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_qualification_id_fkey" FOREIGN KEY ("tenant_id", "qualification_id") REFERENCES "qualifications"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_removed_by_fkey" FOREIGN KEY ("tenant_id", "removed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "training_courses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_courses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "training_courses"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "training_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "training_sessions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "training_participants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_participants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "training_participants"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "training_courses"
  ADD CONSTRAINT "training_courses_archive_check"
    CHECK (("archived_at" IS NULL) = ("archived_by" IS NULL)),
  ADD CONSTRAINT "training_courses_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  ADD CONSTRAINT "training_courses_labels_check" CHECK (jsonb_typeof("labels") = 'object'),
  ADD CONSTRAINT "training_courses_validity_check" CHECK (
    ("validity_months" IS NULL OR "validity_months" BETWEEN 1 AND 120)
    AND ("qualification_type_id" IS NOT NULL OR "validity_months" IS NULL)
  );

-- Planned; validated with its date and author; or cancelled with its date, author and reason.
ALTER TABLE "training_sessions"
  ADD CONSTRAINT "training_sessions_status_check"
    CHECK ("status" IN ('PLANNED', 'VALIDATED', 'CANCELLED')),
  ADD CONSTRAINT "training_sessions_period_check" CHECK ("ends_on" >= "starts_on"),
  ADD CONSTRAINT "training_sessions_trainer_check"
    CHECK (btrim("trainer") <> '' AND char_length("trainer") <= 200),
  ADD CONSTRAINT "training_sessions_validation_check" CHECK (
    ("status" = 'VALIDATED') = ("validated_at" IS NOT NULL)
    AND ("validated_at" IS NULL) = ("validated_by" IS NULL)
  ),
  ADD CONSTRAINT "training_sessions_cancellation_check" CHECK (
    (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL))
    AND ("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)
    AND (("cancelled_at" IS NULL) = (btrim(coalesce("cancellation_reason", '')) = ''))
  );

-- An absent person has no result; a removed participant keeps when and by whom.
ALTER TABLE "training_participants"
  ADD CONSTRAINT "training_participants_attendance_check"
    CHECK ("attendance" IS NULL OR "attendance" IN ('PRESENT', 'ABSENT')),
  ADD CONSTRAINT "training_participants_result_check" CHECK (
    "result" IS NULL OR ("result" IN ('PASSED', 'FAILED') AND "attendance" = 'PRESENT')
  ),
  ADD CONSTRAINT "training_participants_removal_check"
    CHECK (("removed_at" IS NULL) = ("removed_by" IS NULL)),
  ADD CONSTRAINT "training_participants_delivery_check" CHECK (
    "qualification_id" IS NULL
    OR ("attendance" = 'PRESENT' AND "result" = 'PASSED' AND "removed_at" IS NULL)
  );

-- A course is never deleted (archived instead); its code and author never change.
CREATE OR REPLACE FUNCTION training_courses_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a training course is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code and the author of a training course never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "training_courses_guard"
  BEFORE UPDATE OR DELETE ON "training_courses"
  FOR EACH ROW EXECUTE FUNCTION training_courses_guard();

-- A session is never deleted; its number, course, site and author never change; once
-- validated or cancelled, it changes no more. A session is validated only when the
-- shared rules hold: every participant's attendance known, every one present with a
-- result, at least one participant.
CREATE OR REPLACE FUNCTION training_sessions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a training session is never deleted: cancel it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'PLANNED' THEN
    RAISE EXCEPTION 'a validated or cancelled session changes no more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."course_id" <> OLD."course_id"
     OR NEW."site_id" <> OLD."site_id" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the number, course, site and author of a session never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'VALIDATED' AND (
    NOT EXISTS (
      SELECT 1 FROM "training_participants"
      WHERE "tenant_id" = NEW."tenant_id" AND "session_id" = NEW."id" AND "removed_at" IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM "training_participants"
      WHERE "tenant_id" = NEW."tenant_id" AND "session_id" = NEW."id" AND "removed_at" IS NULL
        AND ("attendance" IS NULL OR ("attendance" = 'PRESENT' AND "result" IS NULL))
    )
  ) THEN
    RAISE EXCEPTION 'a session is validated once every attendance and result is known'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "training_sessions_guard"
  BEFORE UPDATE OR DELETE ON "training_sessions"
  FOR EACH ROW EXECUTE FUNCTION training_sessions_guard();

-- A participant is never deleted (removed, marked, instead). Registered and changed only
-- while the session is planned — except the delivered qualification, written once
-- during the validation itself.
CREATE OR REPLACE FUNCTION training_participants_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  session_status TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a participant is never deleted: remove them'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT "status" INTO session_status FROM "training_sessions"
    WHERE "tenant_id" = NEW."tenant_id" AND "id" = NEW."session_id";
  IF TG_OP = 'INSERT' THEN
    IF session_status <> 'PLANNED' THEN
      RAISE EXCEPTION 'participants are registered while the session is planned'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."session_id" <> OLD."session_id" OR NEW."person_id" <> OLD."person_id"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the session, person and author of a participant never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF session_status <> 'PLANNED' THEN
    -- Only the delivery of the qualification, once, right as the session is validated.
    IF session_status <> 'VALIDATED' OR OLD."qualification_id" IS NOT NULL
       OR NEW."qualification_id" IS NULL
       OR NEW."attendance" IS DISTINCT FROM OLD."attendance"
       OR NEW."result" IS DISTINCT FROM OLD."result"
       OR NEW."removed_at" IS DISTINCT FROM OLD."removed_at" THEN
      RAISE EXCEPTION 'a participant of a closed session changes no more'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."qualification_id" IS NOT NULL THEN
    RAISE EXCEPTION 'a qualification is delivered when the session is validated'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "training_participants_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "training_participants"
  FOR EACH ROW EXECUTE FUNCTION training_participants_guard();

-- The session that delivered a qualification never changes either.
CREATE OR REPLACE FUNCTION qualifications_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a qualification is never deleted: withdraw it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'WITHDRAWN' THEN
    RAISE EXCEPTION 'a withdrawn qualification changes no more' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."person_id" <> OLD."person_id" OR NEW."type_id" <> OLD."type_id"
     OR NEW."obtained_on" <> OLD."obtained_on"
     OR NEW."expires_on" IS DISTINCT FROM OLD."expires_on"
     OR NEW."training_session_id" IS DISTINCT FROM OLD."training_session_id"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'what was granted never changes: withdraw and grant again'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
