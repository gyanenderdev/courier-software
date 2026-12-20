-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "addWeight" DECIMAL(10,3),
ADD COLUMN     "consignerWeight" DECIMAL(10,3),
ADD COLUMN     "weightBasis" TEXT,
ADD COLUMN     "weightOverride" JSONB;

-- AlterTable
ALTER TABLE "ShipmentBox" ADD COLUMN     "count" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "WeightRule" (
    "id" TEXT NOT NULL,
    "customerId" TEXT,
    "serviceId" TEXT,
    "docType" TEXT NOT NULL DEFAULT 'ALL',
    "volumetricDivisor" INTEGER,
    "rounding" DECIMAL(6,3),
    "multiplier" DECIMAL(6,3) NOT NULL DEFAULT 1,
    "volDiscountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "halfWeight" BOOLEAN NOT NULL DEFAULT false,
    "lineWise" BOOLEAN NOT NULL DEFAULT false,
    "minWeight" DECIMAL(10,3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeightRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeightRule_customerId_idx" ON "WeightRule"("customerId");

-- CreateIndex
CREATE INDEX "WeightRule_serviceId_idx" ON "WeightRule"("serviceId");

-- AddForeignKey
ALTER TABLE "WeightRule" ADD CONSTRAINT "WeightRule_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeightRule" ADD CONSTRAINT "WeightRule_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;
