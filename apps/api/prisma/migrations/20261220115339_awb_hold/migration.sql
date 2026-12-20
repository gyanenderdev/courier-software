-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT,
ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "heldById" TEXT,
ADD COLUMN     "holdReason" TEXT,
ADD COLUMN     "onHold" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Shipment_onHold_idx" ON "Shipment"("onHold");
