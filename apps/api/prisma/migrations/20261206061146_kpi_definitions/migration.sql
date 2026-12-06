-- CreateTable
CREATE TABLE "kpi_definitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "kpi_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_definition_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "effective_from" VARCHAR(7) NOT NULL,
    "content" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_definition_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kpi_definitions_tenant_id_id_key" ON "kpi_definitions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_definitions_tenant_id_code_key" ON "kpi_definitions"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_definition_versions_tenant_id_definition_id_number_key" ON "kpi_definition_versions"("tenant_id", "definition_id", "number");

-- AddForeignKey
ALTER TABLE "kpi_definitions" ADD CONSTRAINT "kpi_definitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_definitions" ADD CONSTRAINT "kpi_definitions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_definitions" ADD CONSTRAINT "kpi_definitions_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_definition_versions" ADD CONSTRAINT "kpi_definition_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_definition_versions" ADD CONSTRAINT "kpi_definition_versions_tenant_id_definition_id_fkey" FOREIGN KEY ("tenant_id", "definition_id") REFERENCES "kpi_definitions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_definition_versions" ADD CONSTRAINT "kpi_definition_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- tenant isolation
ALTER TABLE "kpi_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kpi_definitions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "kpi_definitions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
ALTER TABLE "kpi_definition_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kpi_definition_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "kpi_definition_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity
-- KPI_CODE_PATTERN and PERIOD_PATTERN (packages/shared/src/kpi.ts, worked-hours.ts).
ALTER TABLE "kpi_definitions"
  ADD CONSTRAINT "kpi_definitions_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$');
ALTER TABLE "kpi_definition_versions"
  ADD CONSTRAINT "kpi_definition_versions_effective_from_check"
    CHECK ("effective_from" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "kpi_definition_versions_number_check" CHECK ("number" >= 1);

-- A definition is never deleted; its code never changes.
CREATE OR REPLACE FUNCTION kpi_definitions_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an indicator is never deleted: archive it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."tenant_id" <> OLD."tenant_id" OR NEW."code" <> OLD."code"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code of an indicator is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "kpi_definitions_guard"
  BEFORE UPDATE OR DELETE ON "kpi_definitions"
  FOR EACH ROW EXECUTE FUNCTION kpi_definitions_guard();

-- A version is written once: the next number, applying no earlier than the version
-- before, on a definition that is not archived. Never changed nor deleted.
CREATE OR REPLACE FUNCTION kpi_definition_versions_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  previous RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an indicator version is never changed nor deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "kpi_definitions" d
     WHERE d."tenant_id" = NEW."tenant_id" AND d."id" = NEW."definition_id"
       AND d."archived_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'an archived indicator takes no new version' USING ERRCODE = 'check_violation';
  END IF;
  SELECT v."number", v."effective_from" INTO previous FROM "kpi_definition_versions" v
   WHERE v."tenant_id" = NEW."tenant_id" AND v."definition_id" = NEW."definition_id"
   ORDER BY v."number" DESC LIMIT 1;
  IF NEW."number" <> COALESCE(previous."number", 0) + 1 THEN
    RAISE EXCEPTION 'indicator versions are numbered in sequence' USING ERRCODE = 'check_violation';
  END IF;
  IF previous."effective_from" IS NOT NULL AND NEW."effective_from" < previous."effective_from" THEN
    RAISE EXCEPTION 'a version cannot apply before the previous one' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "kpi_definition_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "kpi_definition_versions"
  FOR EACH ROW EXECUTE FUNCTION kpi_definition_versions_guard();
