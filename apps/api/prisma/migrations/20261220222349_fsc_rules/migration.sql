-- CreateTable
CREATE TABLE "FscRule" (
    "id" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "customerId" TEXT,
    "serviceId" TEXT,
    "vendorId" TEXT,
    "percent" DECIMAL(6,2) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FscRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FscRule_side_effectiveFrom_idx" ON "FscRule"("side", "effectiveFrom");
