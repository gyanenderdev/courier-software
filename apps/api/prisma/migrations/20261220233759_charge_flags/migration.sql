-- AlterTable
ALTER TABLE "ChargeMaster" ADD COLUMN     "applyFscPurchase" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "customerOptional" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "drsAttemptCharge" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "editableName" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hideInInvoice" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isDefault" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isManual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sac" TEXT,
ADD COLUMN     "showInDutyInvoice" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "showOnAwb" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "specialService" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vendorOptional" BOOLEAN NOT NULL DEFAULT false;
