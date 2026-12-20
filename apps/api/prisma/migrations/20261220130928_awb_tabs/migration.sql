-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "cloneReason" TEXT,
ADD COLUMN     "clonedFromId" TEXT;

-- CreateTable
CREATE TABLE "ShipmentAttachment" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "visibleToCustomer" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentComment" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT true,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShipmentAttachment_shipmentId_idx" ON "ShipmentAttachment"("shipmentId");

-- CreateIndex
CREATE INDEX "ShipmentComment_shipmentId_createdAt_idx" ON "ShipmentComment"("shipmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "ShipmentAttachment" ADD CONSTRAINT "ShipmentAttachment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentComment" ADD CONSTRAINT "ShipmentComment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
