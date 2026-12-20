-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "einvoiceSettings" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "EInvoice" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "invoiceId" TEXT,
    "noteId" TEXT,
    "status" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "irn" TEXT,
    "ackNo" TEXT,
    "ackDate" TIMESTAMP(3),
    "signedQrCode" TEXT,
    "signedInvoice" TEXT,
    "payload" JSONB,
    "error" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelRemark" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EInvoice_invoiceId_key" ON "EInvoice"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "EInvoice_noteId_key" ON "EInvoice"("noteId");

-- CreateIndex
CREATE UNIQUE INDEX "EInvoice_irn_key" ON "EInvoice"("irn");

-- AddForeignKey
ALTER TABLE "EInvoice" ADD CONSTRAINT "EInvoice_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EInvoice" ADD CONSTRAINT "EInvoice_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "CustomerNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;
