-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "nonTaxableAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "nonTaxableAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "salesEditedAt" TIMESTAMP(3),
ADD COLUMN     "salesEditedById" TEXT,
ADD COLUMN     "salesOverride" JSONB;

-- CreateTable
CREATE TABLE "ChargeMaster" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "basis" TEXT NOT NULL DEFAULT 'FIXED',
    "defaultAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "applyFsc" BOOLEAN NOT NULL DEFAULT false,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChargeMaster_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChargeMaster_code_key" ON "ChargeMaster"("code");
