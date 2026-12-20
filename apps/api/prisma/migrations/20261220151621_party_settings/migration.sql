-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "accountCode" TEXT,
ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'INR',
ADD COLUMN     "customerCategory" TEXT,
ADD COLUMN     "customerType" TEXT,
ADD COLUMN     "originHubId" TEXT,
ADD COLUMN     "parentCustomerId" TEXT,
ADD COLUMN     "salesmanId" TEXT;

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "settings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "settings" JSONB NOT NULL DEFAULT '{}';
