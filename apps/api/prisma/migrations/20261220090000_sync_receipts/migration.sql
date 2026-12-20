-- CreateEnum
CREATE TYPE "SyncOutcome" AS ENUM ('ACCEPTED', 'REPLAYED', 'REFUSED', 'CONFLICT');

-- CreateTable
CREATE TABLE "sync_receipts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "event_key" TEXT,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "client_recorded_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "outcome" "SyncOutcome" NOT NULL,
    "http_status" INTEGER NOT NULL,
    "error_code" TEXT,
    "error_reason" TEXT,

    CONSTRAINT "sync_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sync_receipts_tenant_id_received_at_idx" ON "sync_receipts"("tenant_id", "received_at" DESC);

-- CreateIndex
CREATE INDEX "sync_receipts_tenant_id_device_id_received_at_idx" ON "sync_receipts"("tenant_id", "device_id", "received_at" DESC);

-- CreateIndex
CREATE INDEX "sync_receipts_tenant_id_user_id_received_at_idx" ON "sync_receipts"("tenant_id", "user_id", "received_at" DESC);

-- AddForeignKey
ALTER TABLE "sync_receipts" ADD CONSTRAINT "sync_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_receipts" ADD CONSTRAINT "sync_receipts_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_receipts" ADD CONSTRAINT "sync_receipts_tenant_id_device_id_fkey" FOREIGN KEY ("tenant_id", "device_id") REFERENCES "devices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Consistency of a receipt: an accepted or replayed write answered with success and
-- carries no error; a conflict is a 409; a refusal is any other failure, with its code.
ALTER TABLE "sync_receipts"
  ADD CONSTRAINT "sync_receipts_method_check"
    CHECK ("method" IN ('POST', 'PUT', 'PATCH', 'DELETE')),
  ADD CONSTRAINT "sync_receipts_route_check"
    CHECK ("route" IS NOT NULL AND char_length("route") BETWEEN 1 AND 300),
  ADD CONSTRAINT "sync_receipts_event_key_check"
    CHECK ("event_key" IS NULL OR char_length("event_key") BETWEEN 8 AND 100),
  ADD CONSTRAINT "sync_receipts_outcome_check"
    CHECK (
      CASE "outcome"
        WHEN 'ACCEPTED' THEN "http_status" BETWEEN 200 AND 299 AND "error_code" IS NULL
        WHEN 'REPLAYED' THEN "http_status" BETWEEN 200 AND 299 AND "error_code" IS NULL
        WHEN 'CONFLICT' THEN "http_status" = 409 AND "error_code" IS NOT NULL
        ELSE "http_status" BETWEEN 400 AND 599 AND "http_status" <> 409
          AND "error_code" IS NOT NULL
      END
    ),
  ADD CONSTRAINT "sync_receipts_reason_check"
    CHECK ("error_reason" IS NULL OR "error_code" IS NOT NULL);

-- Row-Level Security
ALTER TABLE "sync_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "sync_receipts"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Append-only: no role but the owner may change or remove a receipt.
DO $$
DECLARE
  grantee_name text;
BEGIN
  FOR grantee_name IN
    SELECT DISTINCT grantee
      FROM information_schema.role_table_grants
     WHERE table_schema = current_schema()
       AND table_name = 'sync_receipts'
       AND grantee <> current_user
  LOOP
    EXECUTE format(
      'REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE sync_receipts FROM %I',
      grantee_name
    );
  END LOOP;
END;
$$;

-- Guard of a receipt: never changed nor deleted (even by the owner); written only for
-- a device of the user it names.
CREATE OR REPLACE FUNCTION sync_receipts_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'sync_receipts is append-only: % is not allowed', TG_OP
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "devices" d
     WHERE d."tenant_id" = NEW."tenant_id"
       AND d."id" = NEW."device_id"
       AND d."user_id" = NEW."user_id"
  ) THEN
    RAISE EXCEPTION 'a receipt names a device of its own user' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sync_receipts_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "sync_receipts"
  FOR EACH ROW EXECUTE FUNCTION sync_receipts_guard();

CREATE TRIGGER "sync_receipts_no_truncate"
  BEFORE TRUNCATE ON "sync_receipts"
  FOR EACH STATEMENT EXECUTE FUNCTION sync_receipts_guard();

