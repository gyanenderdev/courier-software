-- AlterTable
ALTER TABLE "PurchaseBill" ADD COLUMN     "dueDate" TIMESTAMP(3),
ADD COLUMN     "flightNo" TEXT,
ADD COLUMN     "goodsDescription" TEXT,
ADD COLUMN     "grossWeight" DECIMAL(12,3),
ADD COLUMN     "items" JSONB,
ADD COLUMN     "jobNo" TEXT,
ADD COLUMN     "mawbNo" TEXT,
ADD COLUMN     "portOfArrival" TEXT,
ADD COLUMN     "portOfDeparture" TEXT,
ADD COLUMN     "shipperName" TEXT,
ADD COLUMN     "subAgent" TEXT;
