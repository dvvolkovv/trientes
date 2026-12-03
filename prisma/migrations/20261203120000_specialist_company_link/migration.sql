-- Слайс DD: привязка профиля специалиста к предприятию.
-- Миграция аддитивная: колонка с умолчанием и новая таблица, данных не трогает.

ALTER TABLE "CompanyMember"
  ADD COLUMN "canActForCompany" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CompanyMemberInvite" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "CompanyRole" NOT NULL DEFAULT 'VIEWER',
  "invitedById" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "declinedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompanyMemberInvite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CompanyMemberInvite_userId_createdAt_idx" ON "CompanyMemberInvite"("userId", "createdAt");
CREATE INDEX "CompanyMemberInvite_companyId_createdAt_idx" ON "CompanyMemberInvite"("companyId", "createdAt");

ALTER TABLE "CompanyMemberInvite"
  ADD CONSTRAINT "CompanyMemberInvite_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyMemberInvite"
  ADD CONSTRAINT "CompanyMemberInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyMemberInvite"
  ADD CONSTRAINT "CompanyMemberInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
