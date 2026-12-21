-- AlterTable
ALTER TABLE "PickupRequest" ADD COLUMN     "amount" DECIMAL(12,2),
ADD COLUMN     "awbsReceived" INTEGER,
ADD COLUMN     "dockets" INTEGER,
ADD COLUMN     "pcsReceived" INTEGER,
ADD COLUMN     "volWeight" DECIMAL(10,3);

-- AlterTable
ALTER TABLE "PickupSheet" ADD COLUMN     "driverName" TEXT,
ADD COLUMN     "routeCode" TEXT,
ADD COLUMN     "vehicleDetail" TEXT;
