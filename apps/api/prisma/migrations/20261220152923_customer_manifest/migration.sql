-- CreateTable
CREATE TABLE "CustomerManifest" (
    "id" TEXT NOT NULL,
    "manifestNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "hubId" TEXT,
    "manifestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "bags" INTEGER NOT NULL DEFAULT 0,
    "vehicleNo" TEXT,
    "remarks" TEXT,
    "createdById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerManifest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerManifestItem" (
    "id" TEXT NOT NULL,
    "manifestId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedById" TEXT,

    CONSTRAINT "CustomerManifestItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerManifest_manifestNo_key" ON "CustomerManifest"("manifestNo");

-- CreateIndex
CREATE INDEX "CustomerManifest_customerId_manifestDate_idx" ON "CustomerManifest"("customerId", "manifestDate");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerManifestItem_manifestId_shipmentId_key" ON "CustomerManifestItem"("manifestId", "shipmentId");

-- AddForeignKey
ALTER TABLE "CustomerManifest" ADD CONSTRAINT "CustomerManifest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerManifest" ADD CONSTRAINT "CustomerManifest_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "Hub"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerManifestItem" ADD CONSTRAINT "CustomerManifestItem_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "CustomerManifest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerManifestItem" ADD CONSTRAINT "CustomerManifestItem_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
