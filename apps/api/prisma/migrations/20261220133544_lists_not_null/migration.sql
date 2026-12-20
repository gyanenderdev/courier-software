UPDATE "Role" SET "permissions" = '[]'::jsonb WHERE "permissions" IS NULL;
UPDATE "Inquiry" SET "destinations" = '[]'::jsonb WHERE "destinations" IS NULL;
ALTER TABLE "Role" ALTER COLUMN "permissions" SET NOT NULL;
ALTER TABLE "Inquiry" ALTER COLUMN "destinations" SET NOT NULL;
