ALTER TABLE "permits" ADD COLUMN     "zone_id" UUID;

-- CreateTable
CREATE TABLE "permit_zones" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "permit_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permit_simops_decisions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "first_permit_id" UUID NOT NULL,
    "second_permit_id" UUID NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "decided_by" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "permit_simops_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "permit_zones_tenant_id_id_key" ON "permit_zones"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "permit_zones_tenant_id_site_id_code_key" ON "permit_zones"("tenant_id", "site_id", "code");

-- CreateIndex
CREATE INDEX "permit_simops_decisions_tenant_id_first_permit_id_second_pe_idx" ON "permit_simops_decisions"("tenant_id", "first_permit_id", "second_permit_id", "decided_at");

-- CreateIndex
CREATE UNIQUE INDEX "permit_simops_decisions_tenant_id_id_key" ON "permit_simops_decisions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "permits_tenant_id_zone_id_status_idx" ON "permits"("tenant_id", "zone_id", "status");

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenant_id_zone_id_fkey" FOREIGN KEY ("tenant_id", "zone_id") REFERENCES "permit_zones"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_zones" ADD CONSTRAINT "permit_zones_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_zones" ADD CONSTRAINT "permit_zones_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_zones" ADD CONSTRAINT "permit_zones_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_zones" ADD CONSTRAINT "permit_zones_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_simops_decisions" ADD CONSTRAINT "permit_simops_decisions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_simops_decisions" ADD CONSTRAINT "permit_simops_decisions_tenant_id_first_permit_id_fkey" FOREIGN KEY ("tenant_id", "first_permit_id") REFERENCES "permits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_simops_decisions" ADD CONSTRAINT "permit_simops_decisions_tenant_id_second_permit_id_fkey" FOREIGN KEY ("tenant_id", "second_permit_id") REFERENCES "permits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_simops_decisions" ADD CONSTRAINT "permit_simops_decisions_tenant_id_decided_by_fkey" FOREIGN KEY ("tenant_id", "decided_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- tenant isolation

ALTER TABLE "permit_zones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_zones" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_zones"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "permit_simops_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_simops_decisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_simops_decisions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "permit_zones"
  ADD CONSTRAINT "permit_zones_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  ADD CONSTRAINT "permit_zones_name_check"
    CHECK ("name" IS NOT NULL AND length(btrim("name")) > 0 AND char_length("name") <= 120),
  ADD CONSTRAINT "permit_zones_archive_check"
    CHECK (("archived_at" IS NULL) = ("archived_by" IS NULL));

ALTER TABLE "permit_simops_decisions"
  ADD CONSTRAINT "permit_simops_decisions_decision_check"
    CHECK ("decision" IN ('ACCEPTED', 'REFUSED')),
  ADD CONSTRAINT "permit_simops_decisions_reason_check"
    CHECK ("reason" IS NOT NULL AND length(btrim("reason")) > 0 AND char_length("reason") <= 2000),
  ADD CONSTRAINT "permit_simops_decisions_pair_check"
    CHECK ("first_permit_id" < "second_permit_id");

-- A zone is never deleted; its site, code and author never change.
CREATE OR REPLACE FUNCTION permit_zones_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a work zone is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."site_id" <> OLD."site_id" OR NEW."code" <> OLD."code"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the site, code and author of a work zone never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_zones_guard"
  BEFORE UPDATE OR DELETE ON "permit_zones"
  FOR EACH ROW EXECUTE FUNCTION permit_zones_guard();

-- Whether a permit has, at `p_at`, an overlap in its zone without an accepted latest
-- decision, as `permitsOverlap` and `simopsAccepted` say (packages/shared): another permit
-- of the zone, submitted, approved, active or suspended, not past its end, whose planned
-- period crosses this one.
CREATE OR REPLACE FUNCTION permit_unaccepted_overlap(p_permit "permits", p_at TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT p_permit."zone_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "permits" AS o
    WHERE o."tenant_id" = p_permit."tenant_id" AND o."zone_id" = p_permit."zone_id"
      AND o."id" <> p_permit."id"
      AND o."status" IN ('SUBMITTED', 'APPROVED', 'ACTIVE', 'SUSPENDED')
      AND o."starts_at" IS NOT NULL AND o."ends_at" > p_at
      AND o."starts_at" < p_permit."ends_at" AND p_permit."starts_at" < o."ends_at"
      AND coalesce((
        SELECT d."decision" FROM "permit_simops_decisions" AS d
        WHERE d."tenant_id" = p_permit."tenant_id"
          AND d."first_permit_id" = least(p_permit."id", o."id")
          AND d."second_permit_id" = greatest(p_permit."id", o."id")
        ORDER BY d."decided_at" DESC, d."id" DESC
        LIMIT 1
      ), '') <> 'ACCEPTED'
  );
$$;

-- The zone of a permit is an active zone of its site, chosen while a draft; a permit is
-- submitted with a zone once its site has an active one; activation and resumption need
-- every overlap of the zone accepted.
CREATE OR REPLACE FUNCTION permits_simops_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."zone_id" IS DISTINCT FROM OLD."zone_id"
     AND OLD."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'only a draft permit is edited' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."zone_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."zone_id" IS DISTINCT FROM OLD."zone_id")
     AND NOT EXISTS (
       SELECT 1 FROM "permit_zones" AS z
       WHERE z."tenant_id" = NEW."tenant_id" AND z."id" = NEW."zone_id"
         AND z."site_id" = NEW."site_id" AND z."archived_at" IS NULL
     ) THEN
    RAISE EXCEPTION 'the zone of a permit is an active zone of its site'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED' AND NEW."zone_id" IS NULL
     AND EXISTS (
       SELECT 1 FROM "permit_zones" AS z
       WHERE z."tenant_id" = NEW."tenant_id" AND z."site_id" = NEW."site_id"
         AND z."archived_at" IS NULL
     ) THEN
    RAISE EXCEPTION 'a permit of a site with zones is submitted with its zone'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."status" = 'APPROVED' AND NEW."status" = 'ACTIVE'
      AND permit_unaccepted_overlap(NEW, NEW."activated_at"))
     OR (OLD."status" = 'SUSPENDED' AND NEW."status" = 'ACTIVE'
      AND permit_unaccepted_overlap(NEW, NEW."resumed_at")) THEN
    RAISE EXCEPTION 'an overlap of the permit in its zone is not accepted'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permits_simops_guard"
  BEFORE INSERT OR UPDATE ON "permits"
  FOR EACH ROW EXECUTE FUNCTION permits_simops_guard();

-- Decisions are appended, never changed: about two permits of the same zone, the pair in
-- identifier order, by a user, at the server's instant.
CREATE OR REPLACE FUNCTION permit_simops_decisions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a coactivity decision is never changed nor deleted'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "permits" AS a JOIN "permits" AS b
      ON b."tenant_id" = a."tenant_id" AND b."zone_id" = a."zone_id"
    WHERE a."tenant_id" = NEW."tenant_id" AND a."id" = NEW."first_permit_id"
      AND b."id" = NEW."second_permit_id" AND a."zone_id" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'a coactivity decision is about two permits of the same zone'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_simops_decisions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "permit_simops_decisions"
  FOR EACH ROW EXECUTE FUNCTION permit_simops_decisions_guard();
