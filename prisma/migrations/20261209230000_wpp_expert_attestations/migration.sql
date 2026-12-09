-- Подтверждения экспертов и уровень L4 (слайс FD, ТЗ WPP 5/6/8).
-- Аддитивно и без бэкфилла: признака эксперта не было ни у кого, и приписать его задним
-- числом значило бы выдать наше умолчание за решение платформы (прецеденты AR, DR, DV).

CREATE TYPE "ExpertKind" AS ENUM ('LAB', 'CERTIFIER', 'ASSOCIATION');
CREATE TYPE "AttestationStatus" AS ENUM ('REQUESTED', 'ISSUED', 'DECLINED');

ALTER TABLE "Company"
  ADD COLUMN "expertKind" "ExpertKind",
  ADD COLUMN "expertScope" TEXT,
  ADD COLUMN "expertSince" TIMESTAMP(3),
  ADD COLUMN "expertGrantedById" TEXT,
  ADD COLUMN "expertNote" TEXT;

ALTER TABLE "Company"
  ADD CONSTRAINT "Company_expertGrantedById_fkey"
  FOREIGN KEY ("expertGrantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ProductAttestation" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "block" TEXT NOT NULL,
  "expertCompanyId" TEXT NOT NULL,
  "requestedByCompanyId" TEXT NOT NULL,
  "requestedById" TEXT,
  "note" TEXT,
  "status" "AttestationStatus" NOT NULL DEFAULT 'REQUESTED',
  "scope" TEXT,
  "docNumber" TEXT,
  "docUrl" TEXT,
  "issuedAt" TIMESTAMP(3),
  "issuedById" TEXT,
  "expiresAt" TIMESTAMP(3),
  "snapshot" JSONB,
  "snapshotHash" TEXT,
  "declinedAt" TIMESTAMP(3),
  "declineReason" TEXT,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "revokedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductAttestation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductAttestation_productId_block_expertCompanyId_key"
  ON "ProductAttestation"("productId", "block", "expertCompanyId");
CREATE INDEX "ProductAttestation_expertCompanyId_status_createdAt_idx"
  ON "ProductAttestation"("expertCompanyId", "status", "createdAt");
CREATE INDEX "ProductAttestation_productId_status_idx"
  ON "ProductAttestation"("productId", "status");

ALTER TABLE "ProductAttestation"
  ADD CONSTRAINT "ProductAttestation_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAttestation_expertCompanyId_fkey"
    FOREIGN KEY ("expertCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAttestation_requestedByCompanyId_fkey"
    FOREIGN KEY ("requestedByCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAttestation_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAttestation_issuedById_fkey"
    FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAttestation_revokedById_fkey"
    FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
