-- CreateTable
CREATE TABLE "MasterRecord" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MasterRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MasterRecord_type_name_idx" ON "MasterRecord"("type", "name");

-- CreateIndex
CREATE UNIQUE INDEX "MasterRecord_type_code_key" ON "MasterRecord"("type", "code");
