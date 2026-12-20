-- Слайс HN: заявка покупателя на возврат, ответ продавца и спор.
-- Аддитивно, без бэкфилла: заявок не было, и приписать их задним числом значило бы
-- придумать факт (прецеденты AR, DR, DV, EI).

ALTER TYPE "CaseSubjectType" ADD VALUE 'RETURN_DISPUTE';

CREATE TYPE "ReturnReason" AS ENUM ('NOT_SUITABLE', 'DEFECT', 'NOT_AS_DESCRIBED', 'SERVICE_NOT_PROVIDED', 'CLASS_CANCELLED');
CREATE TYPE "ReturnDecision" AS ENUM ('ACCEPTED', 'EXCHANGE', 'REPAIR', 'PARTIAL', 'REJECTED');
CREATE TYPE "DisputeOutcome" AS ENUM ('RETURNED', 'KEPT');

ALTER TABLE "CountryProfile" ADD COLUMN "consumerBody" TEXT;

CREATE TABLE "ReturnRequest" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "buyerUserId" TEXT,
    "reason" "ReturnReason" NOT NULL,
    "comment" TEXT,
    "photos" JSONB,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondBy" TIMESTAMP(3) NOT NULL,
    "decision" "ReturnDecision",
    "decisionNote" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "disputeOpenedAt" TIMESTAMP(3),
    "disputeOutcome" "DisputeOutcome",
    "disputeNote" TEXT,
    "disputeDecidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReturnRequest_saleId_key" ON "ReturnRequest"("saleId");
CREATE INDEX "ReturnRequest_companyId_requestedAt_idx" ON "ReturnRequest"("companyId", "requestedAt");
CREATE INDEX "ReturnRequest_buyerUserId_requestedAt_idx" ON "ReturnRequest"("buyerUserId", "requestedAt");

ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
