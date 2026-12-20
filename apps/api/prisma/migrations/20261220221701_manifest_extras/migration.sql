-- AlterTable
ALTER TABLE "Manifest" ADD COLUMN     "airline" TEXT,
ADD COLUMN     "arrivalAt" TIMESTAMP(3),
ADD COLUMN     "cdImagePath" TEXT,
ADD COLUMN     "cdNo" TEXT,
ADD COLUMN     "comment" TEXT,
ADD COLUMN     "destHubId" TEXT,
ADD COLUMN     "destination" TEXT,
ADD COLUMN     "dispatchedBy" TEXT,
ADD COLUMN     "forwarder" TEXT,
ADD COLUMN     "iataAgent" TEXT,
ADD COLUMN     "lineHaulVendorId" TEXT,
ADD COLUMN     "manifestDate" TIMESTAMP(3),
ADD COLUMN     "masterEdiBagNo" TEXT,
ADD COLUMN     "mawbImagePath" TEXT,
ADD COLUMN     "noOfBoxes" INTEGER,
ADD COLUMN     "transporterCnote" TEXT,
ADD COLUMN     "vehicleNo" TEXT,
ADD COLUMN     "vendorWeight" DECIMAL(12,3);

-- CreateTable
CREATE TABLE "ManifestCharge" (
    "id" TEXT NOT NULL,
    "manifestId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "gstPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "remarks" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManifestCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ManifestCharge_manifestId_idx" ON "ManifestCharge"("manifestId");

-- AddForeignKey
ALTER TABLE "ManifestCharge" ADD CONSTRAINT "ManifestCharge_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "Manifest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
