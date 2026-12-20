-- CreateEnum
CREATE TYPE "FieldCashKind" AS ENUM ('TOPAY', 'PICKUP', 'OTHER');

-- CreateEnum
CREATE TYPE "FieldCashMode" AS ENUM ('CASH', 'UPI');

-- CreateTable
CREATE TABLE "FieldCash" (
    "id" TEXT NOT NULL,
    "clientRef" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "FieldCashKind" NOT NULL,
    "mode" "FieldCashMode" NOT NULL DEFAULT 'CASH',
    "amount" DECIMAL(12,2) NOT NULL,
    "awbNo" TEXT,
    "pickupId" TEXT,
    "drsItemId" TEXT,
    "note" TEXT,
    "handoverId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FieldCash_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashHandover" (
    "id" TEXT NOT NULL,
    "handoverNo" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "receivedAmt" DECIMAL(12,2),
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashHandover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FieldCash_clientRef_key" ON "FieldCash"("clientRef");

-- CreateIndex
CREATE INDEX "FieldCash_userId_createdAt_idx" ON "FieldCash"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "FieldCash_handoverId_idx" ON "FieldCash"("handoverId");

-- CreateIndex
CREATE UNIQUE INDEX "CashHandover_handoverNo_key" ON "CashHandover"("handoverNo");

-- CreateIndex
CREATE INDEX "CashHandover_userId_createdAt_idx" ON "CashHandover"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "CashHandover_status_idx" ON "CashHandover"("status");

-- AddForeignKey
ALTER TABLE "FieldCash" ADD CONSTRAINT "FieldCash_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "CashHandover"("id") ON DELETE SET NULL ON UPDATE CASCADE;
