-- Реферальные рекомендации (слайс GI, ТЗ универсального профиля).
-- Аддитивно и без бэкфилла: ставок реферальной рекомендации не было ни у одного
-- паспорта и ни у одного предложения, и приписать их задним числом значило бы
-- придумать факт (прецеденты AR, DR, DV, EI).

ALTER TABLE "Product" ADD COLUMN "referralPercent" DECIMAL(5,2);
ALTER TABLE "ProductOffer" ADD COLUMN "referralPercent" DECIMAL(5,2);

CREATE TABLE "ReferralLink" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "recommenderUserId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "offerId" TEXT,
    "rewardPercent" DECIMAL(5,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "claimedByUserId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "purchaseKind" TEXT,
    "purchaseId" TEXT,
    "purchasedAt" TIMESTAMP(3),
    "purchaseAmount" DECIMAL(30,8),
    "rewardAmount" DECIMAL(30,8),
    "currency" TEXT,
    "holdUntil" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,

    CONSTRAINT "ReferralLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReferralLink_code_key" ON "ReferralLink"("code");
CREATE INDEX "ReferralLink_recommenderUserId_createdAt_idx" ON "ReferralLink"("recommenderUserId", "createdAt");
CREATE INDEX "ReferralLink_claimedByUserId_productId_idx" ON "ReferralLink"("claimedByUserId", "productId");
CREATE INDEX "ReferralLink_companyId_productId_idx" ON "ReferralLink"("companyId", "productId");

ALTER TABLE "ReferralLink" ADD CONSTRAINT "ReferralLink_recommenderUserId_fkey" FOREIGN KEY ("recommenderUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferralLink" ADD CONSTRAINT "ReferralLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferralLink" ADD CONSTRAINT "ReferralLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferralLink" ADD CONSTRAINT "ReferralLink_claimedByUserId_fkey" FOREIGN KEY ("claimedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
