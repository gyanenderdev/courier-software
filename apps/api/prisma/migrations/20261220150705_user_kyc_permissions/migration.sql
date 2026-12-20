-- AlterTable
ALTER TABLE "User" ADD COLUMN     "awbServiceTypes" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "birthDate" DATE,
ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "deniedPermissions" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "extraPermissions" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "joiningDate" DATE,
ADD COLUMN     "kycDocPath" TEXT,
ADD COLUMN     "kycNo" TEXT,
ADD COLUMN     "kycType" TEXT,
ADD COLUMN     "lastLogoutAt" TIMESTAMP(3),
ADD COLUMN     "onLeave" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "photoPath" TEXT;
