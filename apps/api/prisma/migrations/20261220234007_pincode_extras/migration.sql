-- AlterTable
ALTER TABLE "Pincode" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "brandingDelivery" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "brandingPickup" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "district" TEXT,
ADD COLUMN     "zoneCodes" TEXT;
