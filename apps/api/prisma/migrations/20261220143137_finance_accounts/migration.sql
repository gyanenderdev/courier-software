-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "bankAccountId" TEXT;

-- AlterTable
ALTER TABLE "VendorPayment" ADD COLUMN     "bankAccountId" TEXT;

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accountNo" TEXT NOT NULL,
    "ifsc" TEXT,
    "branch" TEXT,
    "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "openingDate" DATE NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpeningBalance" (
    "id" TEXT NOT NULL,
    "party" TEXT NOT NULL,
    "customerId" TEXT,
    "vendorId" TEXT,
    "companyId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "asOf" DATE NOT NULL,
    "notes" TEXT,
    "status" "EntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpeningBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankTransfer" (
    "id" TEXT NOT NULL,
    "transferNo" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "toAccountId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "transferDate" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "status" "EntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerRefund" (
    "id" TEXT NOT NULL,
    "refundNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "refundDate" TIMESTAMP(3) NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "EntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorNote" (
    "id" TEXT NOT NULL,
    "noteNo" TEXT NOT NULL,
    "kind" "NoteKind" NOT NULL,
    "noteDate" TIMESTAMP(3) NOT NULL,
    "vendorId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "billId" TEXT,
    "reason" TEXT NOT NULL,
    "taxableAmount" DECIMAL(12,2) NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL,
    "cgst" DECIMAL(12,2) NOT NULL,
    "sgst" DECIMAL(12,2) NOT NULL,
    "igst" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "status" "EntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_companyId_accountNo_key" ON "BankAccount"("companyId", "accountNo");

-- CreateIndex
CREATE INDEX "OpeningBalance_customerId_idx" ON "OpeningBalance"("customerId");

-- CreateIndex
CREATE INDEX "OpeningBalance_vendorId_idx" ON "OpeningBalance"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "BankTransfer_transferNo_key" ON "BankTransfer"("transferNo");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerRefund_refundNo_key" ON "CustomerRefund"("refundNo");

-- CreateIndex
CREATE INDEX "CustomerRefund_customerId_refundDate_idx" ON "CustomerRefund"("customerId", "refundDate");

-- CreateIndex
CREATE UNIQUE INDEX "VendorNote_noteNo_key" ON "VendorNote"("noteNo");

-- CreateIndex
CREATE INDEX "VendorNote_vendorId_noteDate_idx" ON "VendorNote"("vendorId", "noteDate");
