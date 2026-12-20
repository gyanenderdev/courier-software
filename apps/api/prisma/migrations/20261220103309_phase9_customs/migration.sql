-- CreateEnum
CREATE TYPE "CustomsForm" AS ENUM ('CSB_III', 'CSB_IV', 'CSB_V', 'CBE_XI', 'CBE_XII', 'CBE_XIII');

-- CreateEnum
CREATE TYPE "CustomsStatus" AS ENUM ('DRAFT', 'READY', 'FILED', 'CLEARED', 'HELD');

-- CreateEnum
CREATE TYPE "CustomsTax" AS ENUM ('LUT', 'IGST_PAID', 'NOT_APPLICABLE');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "customsSettings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "adCode" TEXT,
ADD COLUMN     "lutNo" TEXT,
ADD COLUMN     "lutValidTill" DATE;

-- AlterTable
ALTER TABLE "ShipmentItem" ADD COLUMN     "unit" TEXT NOT NULL DEFAULT 'PCS';

-- CreateTable
CREATE TABLE "CustomsEntry" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "form" "CustomsForm" NOT NULL,
    "status" "CustomsStatus" NOT NULL DEFAULT 'DRAFT',
    "batchId" TEXT,
    "invoiceNo" TEXT,
    "invoiceDate" DATE,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "exchangeRate" DECIMAL(12,4) NOT NULL DEFAULT 1,
    "invoiceValueFc" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "valueInr" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "iec" TEXT,
    "adCode" TEXT,
    "gstin" TEXT,
    "kycType" TEXT,
    "kycNo" TEXT,
    "taxStatus" "CustomsTax" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "lutNo" TEXT,
    "igstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "stateOfOrigin" TEXT,
    "districtOfOrigin" TEXT,
    "ecommerce" BOOLEAN NOT NULL DEFAULT false,
    "dutyAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "filedRef" TEXT,
    "filedAt" TIMESTAMP(3),
    "clearedAt" TIMESTAMP(3),
    "holdReason" TEXT,
    "remarks" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomsEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomsBatch" (
    "id" TEXT NOT NULL,
    "batchNo" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "port" TEXT,
    "mawbNo" TEXT,
    "flightNo" TEXT,
    "flightDate" DATE,
    "manifestId" TEXT,
    "status" "CustomsStatus" NOT NULL DEFAULT 'READY',
    "filedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomsBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomsEntry_shipmentId_key" ON "CustomsEntry"("shipmentId");

-- CreateIndex
CREATE INDEX "CustomsEntry_status_idx" ON "CustomsEntry"("status");

-- CreateIndex
CREATE INDEX "CustomsEntry_batchId_idx" ON "CustomsEntry"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomsBatch_batchNo_key" ON "CustomsBatch"("batchNo");

-- AddForeignKey
ALTER TABLE "CustomsEntry" ADD CONSTRAINT "CustomsEntry_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomsEntry" ADD CONSTRAINT "CustomsEntry_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CustomsBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
