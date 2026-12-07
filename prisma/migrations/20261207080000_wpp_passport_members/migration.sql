-- Участники паспорта (ТЗ WPP 6 и 6.1, слайс ED). Аддитивно: ни одной строки не
-- переписываем, прежние паспорта участников не имеют и ведут себя как прежде.

CREATE TABLE "ProductMember" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "blocks" TEXT[],
    "expiresAt" TIMESTAMP(3),
    "invitedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductMember_productId_companyId_key" ON "ProductMember"("productId", "companyId");
CREATE INDEX "ProductMember_companyId_createdAt_idx" ON "ProductMember"("companyId", "createdAt");

ALTER TABLE "ProductMember" ADD CONSTRAINT "ProductMember_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductMember" ADD CONSTRAINT "ProductMember_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductMember" ADD CONSTRAINT "ProductMember_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ProductMemberInvite" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "blocks" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invitedById" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByCompanyId" TEXT,
    "declinedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductMemberInvite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProductMemberInvite_userId_createdAt_idx" ON "ProductMemberInvite"("userId", "createdAt");
CREATE INDEX "ProductMemberInvite_productId_createdAt_idx" ON "ProductMemberInvite"("productId", "createdAt");

ALTER TABLE "ProductMemberInvite" ADD CONSTRAINT "ProductMemberInvite_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductMemberInvite" ADD CONSTRAINT "ProductMemberInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductMemberInvite" ADD CONSTRAINT "ProductMemberInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
