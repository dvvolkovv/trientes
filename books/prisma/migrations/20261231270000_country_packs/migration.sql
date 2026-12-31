-- CreateEnum
CREATE TYPE "CountryPackStatus" AS ENUM ('DRAFT', 'VERIFIED');

-- CreateTable
CREATE TABLE "CountryPack" (
    "country" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "CountryPackStatus" NOT NULL DEFAULT 'DRAFT',
    "checkedOn" TEXT NOT NULL,
    "verifiedBy" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "values" JSONB NOT NULL,
    "editedKeys" TEXT[],
    "editedAt" TIMESTAMP(3),
    "editedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CountryPack_pkey" PRIMARY KEY ("country")
);

-- CreateTable
CREATE TABLE "TenantRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "note" TEXT,
    "setBy" TEXT,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantRule_tenantId_key_key" ON "TenantRule"("tenantId", "key");

-- AddForeignKey
ALTER TABLE "TenantRule" ADD CONSTRAINT "TenantRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

