-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "alertEmails" TEXT,
ADD COLUMN     "codAmount" DECIMAL(12,2),
ADD COLUMN     "commercialInvoiceDate" DATE,
ADD COLUMN     "commercialInvoiceNo" TEXT,
ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "ewayBillNo" TEXT,
ADD COLUMN     "forwardingNo2" TEXT,
ADD COLUMN     "forwardingNo3" TEXT,
ADD COLUMN     "insuredValue" DECIMAL(12,2),
ADD COLUMN     "isOda" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mawbNo" TEXT,
ADD COLUMN     "pickupAt" TIMESTAMP(3),
ADD COLUMN     "poNumber" TEXT,
ADD COLUMN     "projectCode" TEXT,
ADD COLUMN     "remarks" TEXT,
ADD COLUMN     "salesmanId" TEXT;

-- CreateTable
CREATE TABLE "AddressBook" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT NOT NULL,
    "state" TEXT,
    "pincode" TEXT,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "taxId" TEXT,
    "kycType" TEXT,
    "kycNumber" TEXT,
    "kycFile" TEXT,
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AddressBook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pincode" (
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "pincode" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT,
    "hubCode" TEXT,
    "oda" BOOLEAN NOT NULL DEFAULT false,
    "serviceable" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pincode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AddressBook_customerId_kind_name_idx" ON "AddressBook"("customerId", "kind", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AddressBook_customerId_kind_code_key" ON "AddressBook"("customerId", "kind", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Pincode_country_pincode_key" ON "Pincode"("country", "pincode");
