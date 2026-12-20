-- CreateEnum
CREATE TYPE "PickupStatus" AS ENUM ('PENDING', 'ASSIGNED', 'PICKED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DrsStatus" AS ENUM ('OPEN', 'OUT', 'CLOSED');

-- CreateEnum
CREATE TYPE "DeliveryResult" AS ENUM ('PENDING', 'DELIVERED', 'UNDELIVERED');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('OPEN', 'DISPATCHED', 'RECEIVED');

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "pickupRequestId" TEXT,
ADD COLUMN     "podPath" TEXT,
ADD COLUMN     "receiverName" TEXT;

-- CreateTable
CREATE TABLE "PickupRequest" (
    "id" TEXT NOT NULL,
    "pickupNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" JSONB NOT NULL,
    "pickupDate" TIMESTAMP(3) NOT NULL,
    "timeSlot" TEXT,
    "pieces" INTEGER NOT NULL DEFAULT 1,
    "weight" DECIMAL(10,3),
    "remarks" TEXT,
    "priority" BOOLEAN NOT NULL DEFAULT false,
    "status" "PickupStatus" NOT NULL DEFAULT 'PENDING',
    "statusReason" TEXT,
    "pickupSheetId" TEXT,
    "pickedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PickupRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickupSheet" (
    "id" TEXT NOT NULL,
    "sheetNo" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "assignedToId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PickupSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Drs" (
    "id" TEXT NOT NULL,
    "drsNo" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "deliveryBoyId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "vehicleNo" TEXT,
    "status" "DrsStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Drs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DrsItem" (
    "id" TEXT NOT NULL,
    "drsId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "result" "DeliveryResult" NOT NULL DEFAULT 'PENDING',
    "receiverName" TEXT,
    "relation" TEXT,
    "reason" TEXT,
    "podPath" TEXT,
    "updatedById" TEXT,
    "resultAt" TIMESTAMP(3),

    CONSTRAINT "DrsItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransferManifest" (
    "id" TEXT NOT NULL,
    "transferNo" TEXT NOT NULL,
    "fromHubId" TEXT NOT NULL,
    "toHubId" TEXT NOT NULL,
    "vehicleNo" TEXT,
    "driverName" TEXT,
    "status" "TransferStatus" NOT NULL DEFAULT 'OPEN',
    "dispatchedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransferManifest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransferItem" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedById" TEXT,

    CONSTRAINT "TransferItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PickupRequest_pickupNo_key" ON "PickupRequest"("pickupNo");

-- CreateIndex
CREATE INDEX "PickupRequest_hubId_pickupDate_idx" ON "PickupRequest"("hubId", "pickupDate");

-- CreateIndex
CREATE INDEX "PickupRequest_status_idx" ON "PickupRequest"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PickupSheet_sheetNo_key" ON "PickupSheet"("sheetNo");

-- CreateIndex
CREATE UNIQUE INDEX "Drs_drsNo_key" ON "Drs"("drsNo");

-- CreateIndex
CREATE UNIQUE INDEX "DrsItem_drsId_shipmentId_key" ON "DrsItem"("drsId", "shipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "TransferManifest_transferNo_key" ON "TransferManifest"("transferNo");

-- CreateIndex
CREATE UNIQUE INDEX "TransferItem_transferId_shipmentId_key" ON "TransferItem"("transferId", "shipmentId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_pickupRequestId_fkey" FOREIGN KEY ("pickupRequestId") REFERENCES "PickupRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupRequest" ADD CONSTRAINT "PickupRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupRequest" ADD CONSTRAINT "PickupRequest_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "Hub"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupRequest" ADD CONSTRAINT "PickupRequest_pickupSheetId_fkey" FOREIGN KEY ("pickupSheetId") REFERENCES "PickupSheet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupSheet" ADD CONSTRAINT "PickupSheet_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "Hub"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupSheet" ADD CONSTRAINT "PickupSheet_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Drs" ADD CONSTRAINT "Drs_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "Hub"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Drs" ADD CONSTRAINT "Drs_deliveryBoyId_fkey" FOREIGN KEY ("deliveryBoyId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DrsItem" ADD CONSTRAINT "DrsItem_drsId_fkey" FOREIGN KEY ("drsId") REFERENCES "Drs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DrsItem" ADD CONSTRAINT "DrsItem_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferManifest" ADD CONSTRAINT "TransferManifest_fromHubId_fkey" FOREIGN KEY ("fromHubId") REFERENCES "Hub"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferManifest" ADD CONSTRAINT "TransferManifest_toHubId_fkey" FOREIGN KEY ("toHubId") REFERENCES "Hub"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferItem" ADD CONSTRAINT "TransferItem_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "TransferManifest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferItem" ADD CONSTRAINT "TransferItem_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
