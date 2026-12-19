-- CreateEnum
CREATE TYPE "EmploymentKind" AS ENUM ('EMPLOYMENT', 'SERVICES');

-- CreateEnum
CREATE TYPE "EmploymentState" AS ENUM ('DRAFT', 'SENT', 'ACTIVE', 'DECLINED', 'WITHDRAWN', 'ENDED');

-- CreateEnum
CREATE TYPE "RateUnit" AS ENUM ('HOUR', 'DAY', 'MONTH');

-- CreateEnum
CREATE TYPE "TerminationInitiator" AS ENUM ('PERSON', 'COMPANY');

-- CreateEnum
CREATE TYPE "TerminationState" AS ENUM ('SUBMITTED', 'ACCEPTED', 'WITHDRAWN', 'DONE');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "contractSeq" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "CountryProfile" ADD COLUMN     "employmentNote" TEXT,
ADD COLUMN     "noticeDays" INTEGER;

-- CreateTable
CREATE TABLE "EmploymentContract" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "EmploymentKind" NOT NULL DEFAULT 'EMPLOYMENT',
    "state" "EmploymentState" NOT NULL DEFAULT 'DRAFT',
    "position" TEXT NOT NULL,
    "role" "CompanyRole" NOT NULL DEFAULT 'VIEWER',
    "roleId" TEXT,
    "rateAmount" DECIMAL(14,2),
    "rateCurrency" TEXT,
    "rateUnit" "RateUnit" NOT NULL DEFAULT 'MONTH',
    "hoursPerWeek" INTEGER,
    "scheduleNote" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "probationUntil" TIMESTAMP(3),
    "noticeDays" INTEGER NOT NULL DEFAULT 14,
    "terms" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "country" TEXT,
    "snapshot" JSONB,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "signedByPersonAt" TIMESTAMP(3),
    "signedByCompanyAt" TIMESTAMP(3),
    "signedByCompanyId" TEXT,
    "declinedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "lastDay" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmploymentContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmploymentTermination" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "initiator" "TerminationInitiator" NOT NULL,
    "state" "TerminationState" NOT NULL DEFAULT 'SUBMITTED',
    "reasonKey" TEXT NOT NULL,
    "comment" TEXT,
    "requestedLastDay" TIMESTAMP(3) NOT NULL,
    "agreedLastDay" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "EmploymentTermination_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmploymentContract_companyId_state_idx" ON "EmploymentContract"("companyId", "state");

-- CreateIndex
CREATE INDEX "EmploymentContract_userId_state_idx" ON "EmploymentContract"("userId", "state");

-- CreateIndex
CREATE INDEX "EmploymentContract_state_lastDay_idx" ON "EmploymentContract"("state", "lastDay");

-- CreateIndex
CREATE UNIQUE INDEX "EmploymentContract_companyId_number_key" ON "EmploymentContract"("companyId", "number");

-- CreateIndex
CREATE INDEX "EmploymentTermination_contractId_submittedAt_idx" ON "EmploymentTermination"("contractId", "submittedAt");

-- AddForeignKey
ALTER TABLE "EmploymentContract" ADD CONSTRAINT "EmploymentContract_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentContract" ADD CONSTRAINT "EmploymentContract_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentContract" ADD CONSTRAINT "EmploymentContract_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "CompanyTeamRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentContract" ADD CONSTRAINT "EmploymentContract_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentContract" ADD CONSTRAINT "EmploymentContract_signedByCompanyId_fkey" FOREIGN KEY ("signedByCompanyId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentTermination" ADD CONSTRAINT "EmploymentTermination_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "EmploymentContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentTermination" ADD CONSTRAINT "EmploymentTermination_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentTermination" ADD CONSTRAINT "EmploymentTermination_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

