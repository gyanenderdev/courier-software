-- CreateEnum
CREATE TYPE "WalletTxnType" AS ENUM ('RECHARGE', 'DEBIT', 'REFUND', 'ADJUST');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "walletBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "walletEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "walletLowAlert" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "WalletTxn" (
    "id" TEXT NOT NULL,
    "txnNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" "WalletTxnType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balanceAfter" DECIMAL(12,2) NOT NULL,
    "shipmentId" TEXT,
    "awbNo" TEXT,
    "receiptId" TEXT,
    "remarks" TEXT,
    "lowAlert" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletTxn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WalletTxn_txnNo_key" ON "WalletTxn"("txnNo");

-- CreateIndex
CREATE INDEX "WalletTxn_customerId_createdAt_idx" ON "WalletTxn"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletTxn_shipmentId_idx" ON "WalletTxn"("shipmentId");

-- CreateIndex
CREATE INDEX "WalletTxn_receiptId_idx" ON "WalletTxn"("receiptId");

-- AddForeignKey
ALTER TABLE "WalletTxn" ADD CONSTRAINT "WalletTxn_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
