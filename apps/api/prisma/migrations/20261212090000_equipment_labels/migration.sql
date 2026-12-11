-- Labels of equipment (lot P4-04, decision D-19 provisional: option A). Each piece of
-- equipment carries a random label (16 random bytes in base64url, 22 characters): no
-- identifier, no number, nothing of the tenant. Existing equipment receives one here;
-- new equipment from the default; a regeneration replaces it (written by the server).

-- AlterTable
ALTER TABLE "equipment" ADD COLUMN     "label" TEXT NOT NULL DEFAULT translate(encode(decode(replace((gen_random_uuid())::text, '-'::text, ''::text), 'hex'::text), 'base64'::text), '+/='::text, '-_'::text);

-- CreateIndex
CREATE UNIQUE INDEX "equipment_tenant_id_label_key" ON "equipment"("tenant_id", "label");

ALTER TABLE "equipment"
  ADD CONSTRAINT "equipment_label_format" CHECK ("label" IS NOT NULL AND "label" ~ '^[A-Za-z0-9_-]{22}$');
