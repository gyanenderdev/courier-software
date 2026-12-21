-- AlterTable
ALTER TABLE "ShipmentItem" ADD COLUMN     "boxNo" INTEGER,
ADD COLUMN     "commodityCode" TEXT,
ADD COLUMN     "gstRate" DECIMAL(5,2);
