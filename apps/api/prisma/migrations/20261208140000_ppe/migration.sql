-- Personal protective equipment: catalogue and issues (lot P3-11).

-- CreateTable
CREATE TABLE "ppe_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "lifespan_months" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "ppe_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ppe_issues" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "person_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "size" TEXT,
    "issued_on" DATE NOT NULL,
    "due_on" DATE,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "returned_on" DATE,
    "lost_on" DATE,
    "loss_reason" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ppe_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ppe_items_tenant_id_id_key" ON "ppe_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ppe_items_tenant_id_code_key" ON "ppe_items"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "ppe_issues_tenant_id_site_id_status_due_on_idx" ON "ppe_issues"("tenant_id", "site_id", "status", "due_on");

-- CreateIndex
CREATE INDEX "ppe_issues_tenant_id_person_id_idx" ON "ppe_issues"("tenant_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "ppe_issues_tenant_id_id_key" ON "ppe_issues"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ppe_issues_tenant_id_number_key" ON "ppe_issues"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "ppe_items" ADD CONSTRAINT "ppe_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_items" ADD CONSTRAINT "ppe_items_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_person_id_fkey" FOREIGN KEY ("tenant_id", "person_id") REFERENCES "people"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "ppe_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_tenant_id_closed_by_fkey" FOREIGN KEY ("tenant_id", "closed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Shape of an issue: a return has its day, a loss its day and reason, and nothing else.
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_status_check"
  CHECK ("status" IN ('ISSUED', 'RETURNED', 'LOST'));
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_closure_check" CHECK (
  ("status" = 'ISSUED' AND "returned_on" IS NULL AND "lost_on" IS NULL
    AND "loss_reason" IS NULL AND "closed_at" IS NULL AND "closed_by" IS NULL)
  OR ("status" = 'RETURNED' AND "returned_on" IS NOT NULL AND "lost_on" IS NULL
    AND "loss_reason" IS NULL AND "closed_at" IS NOT NULL AND "closed_by" IS NOT NULL)
  OR ("status" = 'LOST' AND "lost_on" IS NOT NULL AND "returned_on" IS NULL
    AND "loss_reason" IS NOT NULL AND length(btrim("loss_reason")) > 0 AND "closed_at" IS NOT NULL AND "closed_by" IS NOT NULL)
);
ALTER TABLE "ppe_issues" ADD CONSTRAINT "ppe_issues_dates_check" CHECK (
  ("due_on" IS NULL OR "due_on" > "issued_on")
  AND ("returned_on" IS NULL OR "returned_on" >= "issued_on")
  AND ("lost_on" IS NULL OR "lost_on" >= "issued_on")
);
ALTER TABLE "ppe_items" ADD CONSTRAINT "ppe_items_lifespan_check"
  CHECK ("lifespan_months" IS NULL OR "lifespan_months" BETWEEN 1 AND 120);

-- Row-Level Security: a tenant sees only its own rows.
ALTER TABLE "ppe_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ppe_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ppe_items"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "ppe_issues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ppe_issues" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ppe_issues"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- An article is never deleted; its code and author never change.
CREATE OR REPLACE FUNCTION ppe_items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a PPE article is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."created_by" <> OLD."created_by"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code and the author of a PPE article never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ppe_items_guard"
  BEFORE UPDATE OR DELETE ON "ppe_items"
  FOR EACH ROW EXECUTE FUNCTION ppe_items_guard();

-- An issue is made on the person's site; it is never deleted; what was issued never
-- changes; once returned or lost, it changes no more.
CREATE OR REPLACE FUNCTION ppe_issues_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  person_site UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a PPE issue is never deleted: record its return or loss'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT p."site_id" INTO person_site FROM "people" p
      WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."person_id";
    IF person_site IS DISTINCT FROM NEW."site_id" THEN
      RAISE EXCEPTION 'an article is issued on the site of the person'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'ISSUED' THEN
    RAISE EXCEPTION 'a returned or lost article changes no more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."person_id" <> OLD."person_id"
     OR NEW."item_id" <> OLD."item_id" OR NEW."site_id" <> OLD."site_id"
     OR NEW."size" IS DISTINCT FROM OLD."size" OR NEW."issued_on" <> OLD."issued_on"
     OR NEW."due_on" IS DISTINCT FROM OLD."due_on"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'what was issued never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ppe_issues_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "ppe_issues"
  FOR EACH ROW EXECUTE FUNCTION ppe_issues_guard();
