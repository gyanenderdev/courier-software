-- CreateTable
CREATE TABLE "ShipmentPart" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "partNo" INTEGER NOT NULL,
    "pcNo" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "weight" DECIMAL(10,3) NOT NULL,
    "forwardingNo" TEXT,
    "remarks" TEXT,
    "bagId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipmentPart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentPart_pcNo_key" ON "ShipmentPart"("pcNo");

-- CreateIndex
CREATE INDEX "ShipmentPart_bagId_idx" ON "ShipmentPart"("bagId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentPart_shipmentId_partNo_key" ON "ShipmentPart"("shipmentId", "partNo");

-- AddForeignKey
ALTER TABLE "ShipmentPart" ADD CONSTRAINT "ShipmentPart_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentPart" ADD CONSTRAINT "ShipmentPart_bagId_fkey" FOREIGN KEY ("bagId") REFERENCES "Bag"("id") ON DELETE SET NULL ON UPDATE CASCADE;
