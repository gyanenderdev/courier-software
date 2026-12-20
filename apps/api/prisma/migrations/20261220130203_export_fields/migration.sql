-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "csbForm" TEXT,
ADD COLUMN     "exportReason" TEXT,
ADD COLUMN     "exportType" TEXT,
ADD COLUMN     "igstPaid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "incoterm" TEXT;

-- AlterTable
ALTER TABLE "ShipmentItem" ADD COLUMN     "countryOfOrigin" TEXT DEFAULT 'IN',
ADD COLUMN     "igstAmount" DECIMAL(12,2),
ADD COLUMN     "igstRate" DECIMAL(5,2),
ADD COLUMN     "weight" DECIMAL(10,3);
