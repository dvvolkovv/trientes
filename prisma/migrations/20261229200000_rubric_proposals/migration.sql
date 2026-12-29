-- CreateEnum
CREATE TYPE "RubricProposalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminAction" ADD VALUE 'APPROVE_RUBRIC_PROPOSAL';
ALTER TYPE "AdminAction" ADD VALUE 'REJECT_RUBRIC_PROPOSAL';

-- CreateTable
CREATE TABLE "RubricProposal" (
    "id" TEXT NOT NULL,
    "branch" "RubricBranch" NOT NULL,
    "parentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameLang" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "status" "RubricProposalStatus" NOT NULL DEFAULT 'PENDING',
    "createdRubricId" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RubricProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RubricProposalSupport" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT,
    "productId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RubricProposalSupport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RubricProposal_status_createdAt_idx" ON "RubricProposal"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RubricProposal_parentId_nameKey_status_idx" ON "RubricProposal"("parentId", "nameKey", "status");

-- CreateIndex
CREATE INDEX "RubricProposalSupport_companyId_createdAt_idx" ON "RubricProposalSupport"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RubricProposalSupport_proposalId_companyId_key" ON "RubricProposalSupport"("proposalId", "companyId");

-- AddForeignKey
ALTER TABLE "RubricProposal" ADD CONSTRAINT "RubricProposal_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Rubric"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposal" ADD CONSTRAINT "RubricProposal_createdRubricId_fkey" FOREIGN KEY ("createdRubricId") REFERENCES "Rubric"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposal" ADD CONSTRAINT "RubricProposal_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposalSupport" ADD CONSTRAINT "RubricProposalSupport_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "RubricProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposalSupport" ADD CONSTRAINT "RubricProposalSupport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposalSupport" ADD CONSTRAINT "RubricProposalSupport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RubricProposalSupport" ADD CONSTRAINT "RubricProposalSupport_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

