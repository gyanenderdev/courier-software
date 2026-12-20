-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "costVendorId" TEXT,
ADD COLUMN     "expectedDeliveryAt" TIMESTAMP(3),
ADD COLUMN     "tatDays" INTEGER;
