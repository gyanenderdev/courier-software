-- AlterTable
ALTER TABLE "Bag" ADD COLUMN     "scaleAt" TIMESTAMP(3),
ADD COLUMN     "scaleWeight" DECIMAL(10,3);

-- CreateTable
CREATE TABLE "SpotRateRequest" (
    "id" TEXT NOT NULL,
    "requestNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "serviceId" TEXT,
    "destCountry" TEXT NOT NULL,
    "destPincode" TEXT,
    "destCity" TEXT,
    "destState" TEXT,
    "docType" TEXT NOT NULL DEFAULT 'NDOX',
    "pieces" INTEGER NOT NULL,
    "actualWeight" DECIMAL(10,3) NOT NULL,
    "volumetricWeight" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "chargeableWeight" DECIMAL(10,3) NOT NULL,
    "dimensions" JSONB,
    "requiredTotal" DECIMAL(12,2),
    "remarks" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "freightPerKg" DECIMAL(12,2),
    "fscPercent" DECIMAL(5,2),
    "gstPercent" DECIMAL(5,2),
    "otherCharges" DECIMAL(12,2),
    "quotedTotal" DECIMAL(12,2),
    "purchaseTotal" DECIMAL(12,2),
    "validTill" TIMESTAMP(3),
    "quoteNote" TEXT,
    "quotedById" TEXT,
    "quotedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "shipmentId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpotRateRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MasterTrackingEvent" (
    "id" TEXT NOT NULL,
    "masterNo" TEXT NOT NULL,
    "eventAt" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "location" TEXT,
    "awbCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MasterTrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorComparison" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "referenceNo" TEXT NOT NULL,
    "vendorId" TEXT,
    "notes" TEXT,
    "lines" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorComparison_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SpotRateRequest_requestNo_key" ON "SpotRateRequest"("requestNo");

-- CreateIndex
CREATE UNIQUE INDEX "SpotRateRequest_shipmentId_key" ON "SpotRateRequest"("shipmentId");

-- CreateIndex
CREATE INDEX "SpotRateRequest_customerId_createdAt_idx" ON "SpotRateRequest"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "SpotRateRequest_status_idx" ON "SpotRateRequest"("status");

-- CreateIndex
CREATE INDEX "MasterTrackingEvent_masterNo_idx" ON "MasterTrackingEvent"("masterNo");

-- CreateIndex
CREATE INDEX "VendorComparison_kind_createdAt_idx" ON "VendorComparison"("kind", "createdAt");
