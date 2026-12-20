-- AlterTable
ALTER TABLE "PickupRequest" ADD COLUMN     "boxes" JSONB,
ADD COLUMN     "commitId" TEXT,
ADD COLUMN     "estimateNo" TEXT,
ADD COLUMN     "poNumber" TEXT,
ADD COLUMN     "serviceCode" TEXT,
ADD COLUMN     "tokenNo" TEXT;

-- AlterTable
ALTER TABLE "PickupSheet" ADD COLUMN     "controllerId" TEXT,
ADD COLUMN     "remarks" TEXT,
ADD COLUMN     "routeName" TEXT,
ADD COLUMN     "vehicleNo" TEXT;
