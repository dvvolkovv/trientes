-- Слайс DQ — ИИ-проверка паспорта при заполнении (ТЗ WPP 13.1).
-- Аддитивная: ни одной строки не трогает, бэкфилла нет (у паспортов, заведённых до
-- слайса, проверки не было, и приписывать им исход значило бы придумать факт).

CREATE TYPE "ProductAiVerdict" AS ENUM ('PASS', 'REVIEW', 'BLOCK', 'UNCHECKED');

ALTER TYPE "AdminNotificationKind" ADD VALUE 'PASSPORT_AI_REVIEW';

CREATE TABLE "ProductAiCheck" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "verdict" "ProductAiVerdict" NOT NULL,
    "findings" JSONB NOT NULL,
    "note" TEXT,
    "model" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductAiCheck_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductAiCheck_productId_key" ON "ProductAiCheck"("productId");
CREATE INDEX "ProductAiCheck_verdict_checkedAt_idx" ON "ProductAiCheck"("verdict", "checkedAt");

ALTER TABLE "ProductAiCheck" ADD CONSTRAINT "ProductAiCheck_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductAiCheck" ADD CONSTRAINT "ProductAiCheck_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
