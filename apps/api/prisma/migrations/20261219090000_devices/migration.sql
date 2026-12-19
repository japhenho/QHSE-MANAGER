-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID');

-- AlterTable
ALTER TABLE "auth_sessions" ADD COLUMN     "device_id" UUID;

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "app_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by" UUID,
    "revoked_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "devices_tenant_id_user_id_idx" ON "devices"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_tenant_id_id_key" ON "devices"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "auth_sessions_tenant_id_device_id_idx" ON "auth_sessions"("tenant_id", "device_id");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_device_id_fkey" FOREIGN KEY ("tenant_id", "device_id") REFERENCES "devices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_revoked_by_fkey" FOREIGN KEY ("tenant_id", "revoked_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks
ALTER TABLE "devices" ADD CONSTRAINT "devices_label_check"
  CHECK ("label" IS NOT NULL AND length(btrim("label")) BETWEEN 1 AND 80);
ALTER TABLE "devices" ADD CONSTRAINT "devices_app_version_check"
  CHECK ("app_version" IS NOT NULL AND length(btrim("app_version")) BETWEEN 1 AND 40);
-- A revocation always says when, by whom and why.
ALTER TABLE "devices" ADD CONSTRAINT "devices_revocation_check"
  CHECK (
    ("revoked_at" IS NULL AND "revoked_by" IS NULL AND "revoked_reason" IS NULL)
    OR ("revoked_at" IS NOT NULL AND "revoked_by" IS NOT NULL
        AND "revoked_reason" IS NOT NULL AND length(btrim("revoked_reason")) > 0)
  );

-- Row-Level Security
ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "devices"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Guard of a device: never deleted; owner and platform never change; a revoked device
-- is frozen.
CREATE OR REPLACE FUNCTION devices_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a device is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."user_id" <> OLD."user_id" OR NEW."platform" <> OLD."platform" THEN
    RAISE EXCEPTION 'the owner and the platform of a device never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked device is frozen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "devices_guard" BEFORE UPDATE OR DELETE ON "devices"
  FOR EACH ROW EXECUTE FUNCTION devices_guard();

-- A session opened on a device belongs to the device's owner, and never to a revoked
-- device.
CREATE OR REPLACE FUNCTION auth_sessions_device_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  owner_id uuid;
  revoked timestamptz;
BEGIN
  IF NEW."device_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."device_id" IS DISTINCT FROM OLD."device_id" THEN
      RAISE EXCEPTION 'the device of a session never changes' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT d."user_id", d."revoked_at" INTO owner_id, revoked
    FROM "devices" d WHERE d."tenant_id" = NEW."tenant_id" AND d."id" = NEW."device_id";
  IF owner_id IS DISTINCT FROM NEW."user_id" THEN
    RAISE EXCEPTION 'a device session belongs to the device owner' USING ERRCODE = 'check_violation';
  END IF;
  IF revoked IS NOT NULL THEN
    RAISE EXCEPTION 'no session on a revoked device' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "auth_sessions_device_guard" BEFORE INSERT OR UPDATE ON "auth_sessions"
  FOR EACH ROW EXECUTE FUNCTION auth_sessions_device_guard();
