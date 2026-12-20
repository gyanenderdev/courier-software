-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "tallySettings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "tallyLedger" TEXT;

-- AlterTable
ALTER TABLE "CustomerNote" ADD COLUMN     "tallyExportedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "tallyExportedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PurchaseBill" ADD COLUMN     "tallyExportedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "tallyExportedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "tallyLedger" TEXT;

-- AlterTable
ALTER TABLE "VendorPayment" ADD COLUMN     "tallyExportedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TallyExport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fromDate" TIMESTAMP(3) NOT NULL,
    "toDate" TIMESTAMP(3) NOT NULL,
    "onlyNew" BOOLEAN NOT NULL,
    "counts" JSONB NOT NULL,
    "xml" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TallyExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TallyExport_companyId_createdAt_idx" ON "TallyExport"("companyId", "createdAt");
