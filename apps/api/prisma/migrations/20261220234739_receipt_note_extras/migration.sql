-- AlterTable
ALTER TABLE "CustomerNote" ADD COLUMN     "awbNo" TEXT,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "mailSentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "against" TEXT,
ADD COLUMN     "chequeDate" TIMESTAMP(3),
ADD COLUMN     "deductionAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "gatewayType" TEXT,
ADD COLUMN     "roundOff" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "VendorNote" ADD COLUMN     "awbNo" TEXT,
ADD COLUMN     "category" TEXT;
