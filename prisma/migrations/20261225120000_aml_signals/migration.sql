-- CreateEnum
CREATE TYPE "AmlSignalKind" AS ENUM ('TURNOVER_SPIKE', 'STRUCTURING', 'SANCTIONED_ADDRESS');

-- CreateEnum
CREATE TYPE "AmlSignalOutcome" AS ENUM ('CONFIRMED', 'DISMISSED');

-- AlterEnum
ALTER TYPE "CaseSubjectType" ADD VALUE 'AML_SIGNAL';

-- CreateTable
CREATE TABLE "AmlSignal" (
    "id" TEXT NOT NULL,
    "kind" "AmlSignalKind" NOT NULL,
    "companyId" TEXT NOT NULL,
    "windowKey" TEXT NOT NULL,
    "facts" JSONB NOT NULL,
    "outcome" "AmlSignalOutcome",
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AmlSignal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AmlSignal_companyId_createdAt_idx" ON "AmlSignal"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AmlSignal_kind_companyId_windowKey_key" ON "AmlSignal"("kind", "companyId", "windowKey");

-- AddForeignKey
ALTER TABLE "AmlSignal" ADD CONSTRAINT "AmlSignal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

