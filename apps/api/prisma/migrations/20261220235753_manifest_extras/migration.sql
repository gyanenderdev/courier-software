-- AlterTable
ALTER TABLE "Bag" ADD COLUMN     "sortingCode" TEXT;

-- AlterTable
ALTER TABLE "Manifest" ADD COLUMN     "apiManifestId" TEXT,
ADD COLUMN     "awbServiceType" TEXT,
ADD COLUMN     "cflTotalBags" INTEGER,
ADD COLUMN     "cflTotalWeight" DECIMAL(12,3),
ADD COLUMN     "cftEntryDate" TIMESTAMP(3),
ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "licenseNo" TEXT,
ADD COLUMN     "manifestType" TEXT,
ADD COLUMN     "unitValue" DECIMAL(12,2),
ADD COLUMN     "volumeCapacity" DECIMAL(12,3),
ADD COLUMN     "weightCapacity" DECIMAL(12,3);
