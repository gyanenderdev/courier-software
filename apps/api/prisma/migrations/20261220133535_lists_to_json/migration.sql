-- String lists become JSON arrays so the same schema also runs on SQLite (local testing).
ALTER TABLE "Role" ALTER COLUMN "permissions" DROP DEFAULT;
ALTER TABLE "Role" ALTER COLUMN "permissions" TYPE JSONB USING to_jsonb("permissions");
ALTER TABLE "Inquiry" ALTER COLUMN "destinations" DROP DEFAULT;
ALTER TABLE "Inquiry" ALTER COLUMN "destinations" TYPE JSONB USING to_jsonb("destinations");
