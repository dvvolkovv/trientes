-- Доказательство прав на бренд (ТЗ 13А.3, слайс FC).
-- Аддитивно: прежним заявкам доказательств задним числом не приписываем —
-- их не собирали, и запись об этом была бы придуманным фактом.

ALTER TYPE "ClaimSubjectKind" ADD VALUE 'PRODUCT';

ALTER TABLE "ProductClaim"
  ADD COLUMN "trademarkNumber" TEXT,
  ADD COLUMN "trademarkOffice" TEXT,
  ADD COLUMN "trademarkUrl" TEXT,
  ADD COLUMN "brandDomain" TEXT;

ALTER TABLE "DomainClaimInvite" ADD COLUMN "acceptedCompanyId" TEXT;

ALTER TABLE "DomainClaimInvite"
  ADD CONSTRAINT "DomainClaimInvite_acceptedCompanyId_fkey"
  FOREIGN KEY ("acceptedCompanyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
