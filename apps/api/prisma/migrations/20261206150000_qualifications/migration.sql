-- CreateTable
CREATE TABLE "qualification_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "default_validity_months" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "qualification_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qualifications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "obtained_on" DATE NOT NULL,
    "expires_on" DATE,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawn_by" UUID,
    "withdrawal_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "qualifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qualification_proofs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "qualification_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qualification_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_fitness" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "assessed_on" DATE NOT NULL,
    "valid_until" DATE,
    "recorded_by" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_fitness_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "qualification_types_tenant_id_id_key" ON "qualification_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "qualification_types_tenant_id_code_key" ON "qualification_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "qualifications_tenant_id_person_id_type_id_idx" ON "qualifications"("tenant_id", "person_id", "type_id");

-- CreateIndex
CREATE UNIQUE INDEX "qualifications_tenant_id_id_key" ON "qualifications"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "qualification_proofs_tenant_id_qualification_id_created_at_idx" ON "qualification_proofs"("tenant_id", "qualification_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "qualification_proofs_tenant_id_file_id_key" ON "qualification_proofs"("tenant_id", "file_id");

-- CreateIndex
CREATE INDEX "person_fitness_tenant_id_person_id_assessed_on_idx" ON "person_fitness"("tenant_id", "person_id", "assessed_on");

-- CreateIndex
CREATE UNIQUE INDEX "people_tenant_id_id_key" ON "people"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "qualification_types" ADD CONSTRAINT "qualification_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_types" ADD CONSTRAINT "qualification_types_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_person_id_fkey" FOREIGN KEY ("tenant_id", "person_id") REFERENCES "people"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "qualification_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_withdrawn_by_fkey" FOREIGN KEY ("tenant_id", "withdrawn_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_proofs" ADD CONSTRAINT "qualification_proofs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_proofs" ADD CONSTRAINT "qualification_proofs_tenant_id_qualification_id_fkey" FOREIGN KEY ("tenant_id", "qualification_id") REFERENCES "qualifications"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_proofs" ADD CONSTRAINT "qualification_proofs_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_proofs" ADD CONSTRAINT "qualification_proofs_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_fitness" ADD CONSTRAINT "person_fitness_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_fitness" ADD CONSTRAINT "person_fitness_tenant_id_person_id_fkey" FOREIGN KEY ("tenant_id", "person_id") REFERENCES "people"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_fitness" ADD CONSTRAINT "person_fitness_tenant_id_recorded_by_fkey" FOREIGN KEY ("tenant_id", "recorded_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "qualification_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "qualification_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "qualification_types"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "qualifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "qualifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "qualifications"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "qualification_proofs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "qualification_proofs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "qualification_proofs"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "person_fitness" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "person_fitness" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "person_fitness"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "qualification_types"
  ADD CONSTRAINT "qualification_types_archive_check"
    CHECK (("archived_at" IS NULL) = ("archived_by" IS NULL)),
  ADD CONSTRAINT "qualification_types_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  ADD CONSTRAINT "qualification_types_labels_check" CHECK (jsonb_typeof("labels") = 'object'),
  ADD CONSTRAINT "qualification_types_validity_check"
    CHECK ("default_validity_months" IS NULL OR "default_validity_months" BETWEEN 1 AND 120);

-- Active, or withdrawn with its date, author and reason; the end never before the start.
ALTER TABLE "qualifications"
  ADD CONSTRAINT "qualifications_status_check" CHECK ("status" IN ('ACTIVE', 'WITHDRAWN')),
  ADD CONSTRAINT "qualifications_period_check"
    CHECK ("expires_on" IS NULL OR "expires_on" >= "obtained_on"),
  ADD CONSTRAINT "qualifications_withdrawal_check" CHECK (
    ("status" = 'ACTIVE' AND "withdrawn_at" IS NULL AND "withdrawn_by" IS NULL
      AND "withdrawal_reason" IS NULL)
    OR ("status" = 'WITHDRAWN' AND "withdrawn_at" IS NOT NULL AND "withdrawn_by" IS NOT NULL
      AND btrim(coalesce("withdrawal_reason", '')) <> '')
  );

-- A fit status holds until a day; an unfit one has no end.
ALTER TABLE "person_fitness"
  ADD CONSTRAINT "person_fitness_status_check"
    CHECK ("status" IN ('FIT', 'FIT_WITH_RESTRICTIONS', 'UNFIT')),
  ADD CONSTRAINT "person_fitness_until_check" CHECK (
    (("status" = 'UNFIT') = ("valid_until" IS NULL))
    AND ("valid_until" IS NULL OR "valid_until" >= "assessed_on")
  );

-- A type is never deleted (archived instead); its code and author never change.
CREATE OR REPLACE FUNCTION qualification_types_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a qualification type is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code and the author of a qualification type never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "qualification_types_guard"
  BEFORE UPDATE OR DELETE ON "qualification_types"
  FOR EACH ROW EXECUTE FUNCTION qualification_types_guard();

-- A qualification is never deleted; what was granted never changes; only an active
-- qualification is withdrawn, and a withdrawn one changes no more.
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
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'what was granted never changes: withdraw and grant again'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "qualifications_guard"
  BEFORE UPDATE OR DELETE ON "qualifications"
  FOR EACH ROW EXECUTE FUNCTION qualifications_guard();

-- Proofs are appended only, and only to an active qualification.
CREATE OR REPLACE FUNCTION qualification_proofs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a proof is never changed nor deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "qualifications"
    WHERE "tenant_id" = NEW."tenant_id" AND "id" = NEW."qualification_id"
      AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'a proof is added only to an active qualification'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "qualification_proofs_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "qualification_proofs"
  FOR EACH ROW EXECUTE FUNCTION qualification_proofs_guard();

-- The fitness history is appended only.
CREATE OR REPLACE FUNCTION person_fitness_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the fitness history is never changed nor deleted'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "person_fitness_guard"
  BEFORE UPDATE OR DELETE ON "person_fitness"
  FOR EACH ROW EXECUTE FUNCTION person_fitness_guard();
