-- CreateEnum
CREATE TYPE "MediaAssetKind" AS ENUM ('PHOTO', 'VIDEO', 'AUDIO', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "MediaAssetSurface" AS ENUM ('PRODUCT', 'REVIEW', 'MINI', 'AD', 'COURSE');

-- CreateEnum
CREATE TYPE "MediaClaimBasis" AS ENUM ('OWN_PHOTO', 'OWN_VIDEO', 'OWN_AUDIO', 'TRADEMARK', 'OTHER');

-- CreateEnum
CREATE TYPE "MediaClaimStatus" AS ENUM ('HELD', 'UPHELD', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminAction" ADD VALUE 'APPROVE_MEDIA_CLAIM';
ALTER TYPE "AdminAction" ADD VALUE 'REJECT_MEDIA_CLAIM';

-- AlterEnum
ALTER TYPE "AdminNotificationKind" ADD VALUE 'MEDIA_CLAIMED';

-- AlterEnum
ALTER TYPE "CaseSubjectType" ADD VALUE 'MEDIA_CLAIM';

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "kind" "MediaAssetKind" NOT NULL,
    "surface" "MediaAssetSurface" NOT NULL,
    "uploaderUserId" TEXT,
    "companyId" TEXT,
    "consentVersion" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "bytes" INTEGER,
    "heldAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaClaim" (
    "id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "assetId" TEXT,
    "claimantName" TEXT NOT NULL,
    "claimantEmail" TEXT NOT NULL,
    "claimantOrg" TEXT,
    "basis" "MediaClaimBasis" NOT NULL,
    "statement" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "reporterIpHash" TEXT NOT NULL,
    "reporterUserId" TEXT,
    "status" "MediaClaimStatus" NOT NULL DEFAULT 'HELD',
    "heldAt" TIMESTAMP(3),
    "removed" JSONB,
    "quarantinePath" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_path_key" ON "MediaAsset"("path");

-- CreateIndex
CREATE INDEX "MediaAsset_companyId_createdAt_idx" ON "MediaAsset"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAsset_heldAt_idx" ON "MediaAsset"("heldAt");

-- CreateIndex
CREATE INDEX "MediaClaim_path_createdAt_idx" ON "MediaClaim"("path", "createdAt");

-- CreateIndex
CREATE INDEX "MediaClaim_status_createdAt_idx" ON "MediaClaim"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_uploaderUserId_fkey" FOREIGN KEY ("uploaderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaClaim" ADD CONSTRAINT "MediaClaim_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaClaim" ADD CONSTRAINT "MediaClaim_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaClaim" ADD CONSTRAINT "MediaClaim_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

