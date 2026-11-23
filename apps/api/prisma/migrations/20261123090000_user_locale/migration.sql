-- AlterTable
ALTER TABLE "users" ADD COLUMN     "locale" VARCHAR(10);


-- A language code, never free text. The list of languages is validated by the API;
-- the database only guarantees the shape ("fr", "en", "pt", "pt-BR"...).
ALTER TABLE "users" ADD CONSTRAINT "users_locale_format_check"
  CHECK ("locale" IS NULL OR "locale" ~ '^[a-z]{2}(-[A-Z]{2})?$');
