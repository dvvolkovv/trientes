-- Личный приём платежей (слайс IA). Аддитивная миграция: ни одной живой строки не трогает.
CREATE TABLE "PersonalPayLink" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "linkId" TEXT NOT NULL,
  "merchantId" TEXT NOT NULL,
  "merchantName" TEXT NOT NULL,
  "title" TEXT,
  "unit" TEXT NOT NULL,
  "coinSymbol" TEXT,
  "amount" TEXT,
  "checkedAt" TIMESTAMP(3) NOT NULL,
  "disabledAt" TIMESTAMP(3),
  "hiddenAt" TIMESTAMP(3),
  "hiddenReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PersonalPayLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PersonalPayLink_userId_key" ON "PersonalPayLink"("userId");
ALTER TABLE "PersonalPayLink" ADD CONSTRAINT "PersonalPayLink_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PersonalPayCode" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PersonalPayCode_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PersonalPayCode_userId_usedAt_idx" ON "PersonalPayCode"("userId", "usedAt");
ALTER TABLE "PersonalPayCode" ADD CONSTRAINT "PersonalPayCode_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
