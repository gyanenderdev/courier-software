-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "cin" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "pincode" TEXT,
ADD COLUMN     "sacCode" TEXT,
ADD COLUMN     "website" TEXT;

-- AlterTable
ALTER TABLE "Hub" ADD COLUMN     "address" TEXT,
ADD COLUMN     "airportCode" TEXT,
ADD COLUMN     "airportName" TEXT,
ADD COLUMN     "cashAwbRange" TEXT,
ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "contractHead" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "isDestination" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "otherAwbRange" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "stateCode" TEXT,
ADD COLUMN     "trackingName" TEXT,
ADD COLUMN     "type" TEXT;

-- AlterTable
ALTER TABLE "InvoiceSeries" ADD COLUMN     "code" TEXT,
ADD COLUMN     "invoiceHead" TEXT,
ADD COLUMN     "name" TEXT,
ADD COLUMN     "suffix" TEXT NOT NULL DEFAULT '';
