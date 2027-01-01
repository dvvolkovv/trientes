-- CreateEnum
CREATE TYPE "CountryProposalStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "CountryProposal" (
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "valueHash" TEXT NOT NULL,
    "source" TEXT,
    "note" TEXT,
    "noteLocale" TEXT NOT NULL DEFAULT 'en',
    "status" "CountryProposalStatus" NOT NULL DEFAULT 'PENDING',
    "openKey" TEXT,
    "proposedBySrc" TEXT NOT NULL,
    "proposedByRef" TEXT NOT NULL,
    "proposedByName" TEXT NOT NULL,
    "tenantId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CountryProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CountryProposalSupport" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "userSrc" TEXT NOT NULL,
    "userRef" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "tenantId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CountryProposalSupport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CountryProposal_openKey_key" ON "CountryProposal"("openKey");

-- CreateIndex
CREATE INDEX "CountryProposal_country_status_idx" ON "CountryProposal"("country", "status");

-- CreateIndex
CREATE INDEX "CountryProposal_proposedBySrc_proposedByRef_idx" ON "CountryProposal"("proposedBySrc", "proposedByRef");

-- CreateIndex
CREATE UNIQUE INDEX "CountryProposalSupport_proposalId_userSrc_userRef_key" ON "CountryProposalSupport"("proposalId", "userSrc", "userRef");

-- AddForeignKey
ALTER TABLE "CountryProposalSupport" ADD CONSTRAINT "CountryProposalSupport_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "CountryProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

