-- CreateTable
CREATE TABLE "people" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "first_name" TEXT NOT NULL,
    "employee_number" TEXT,
    "site_id" UUID NOT NULL,
    "employer_id" UUID NOT NULL,
    "user_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "people_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "people_tenant_id_site_id_idx" ON "people"("tenant_id", "site_id");

-- CreateIndex
CREATE INDEX "people_tenant_id_last_name_idx" ON "people"("tenant_id", "last_name");

-- CreateIndex
CREATE UNIQUE INDEX "people_tenant_id_number_key" ON "people"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "people_tenant_id_employee_number_key" ON "people"("tenant_id", "employee_number");

-- CreateIndex
CREATE UNIQUE INDEX "people_tenant_id_user_id_key" ON "people"("tenant_id", "user_id");

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_employer_id_fkey" FOREIGN KEY ("tenant_id", "employer_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- tenant isolation
ALTER TABLE "people" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "people" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "people"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity
-- Archived together: the date and the author, or neither.
ALTER TABLE "people"
  ADD CONSTRAINT "people_archive_check" CHECK (("archived_at" IS NULL) = ("archived_by" IS NULL)),
  ADD CONSTRAINT "people_names_check" CHECK (btrim("last_name") <> '' AND btrim("first_name") <> ''),
  ADD CONSTRAINT "people_employee_number_check"
    CHECK ("employee_number" IS NULL OR "employee_number" = upper(btrim("employee_number")));

-- A person is never deleted (archived instead); the number and the author never change.
CREATE OR REPLACE FUNCTION people_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a person is never deleted: archive it' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the number and the author of a person never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "people_guard"
  BEFORE UPDATE OR DELETE ON "people"
  FOR EACH ROW EXECUTE FUNCTION people_guard();
