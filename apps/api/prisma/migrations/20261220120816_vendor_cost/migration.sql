-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "vendorCharges" JSONB,
ADD COLUMN     "vendorCost" DECIMAL(12,2),
ADD COLUMN     "vendorCostAt" TIMESTAMP(3),
ADD COLUMN     "vendorCostSource" TEXT,
ADD COLUMN     "vendorWeight" DECIMAL(10,3);
