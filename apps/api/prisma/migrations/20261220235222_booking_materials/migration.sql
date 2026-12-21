-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "appointmentAt" TIMESTAMP(3),
ADD COLUMN     "bookingExtra" JSONB,
ADD COLUMN     "materials" JSONB;
