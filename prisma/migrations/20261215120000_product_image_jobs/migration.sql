-- Задания на картинку товара (слайс GL).
-- Аддитивная: таблица и три enum, без бэкфилла — заданий не было, и приписать прежним
-- фото происхождение задним числом значило бы придумать факт (прецеденты AR, DR, DV, EI).

CREATE TYPE "ProductImageStatus" AS ENUM ('PENDING', 'NEEDS_CONFIRM', 'RUNNING', 'DONE', 'REFUSED', 'FAILED');
CREATE TYPE "ProductImageAction" AS ENUM ('EDIT', 'GENERATE', 'REFUSE');
CREATE TYPE "ProductImageVerdict" AS ENUM ('INTACT', 'CHANGED', 'UNCLEAR');

CREATE TABLE "ProductImageJob" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT,
    "actorUserId" TEXT,
    "parentId" TEXT,
    "status" "ProductImageStatus" NOT NULL DEFAULT 'PENDING',
    "action" "ProductImageAction",
    "instruction" TEXT NOT NULL,
    "spokenLanguage" TEXT,
    "prompt" TEXT,
    "note" TEXT,
    "changesProduct" BOOLEAN NOT NULL DEFAULT false,
    "confirmedAt" TIMESTAMP(3),
    "sourceUrl" TEXT,
    "chainRootUrl" TEXT,
    "resultName" TEXT,
    "resultBytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "verdict" "ProductImageVerdict",
    "issues" JSONB,
    "textModel" TEXT,
    "imageModel" TEXT,
    "priceUsd" DECIMAL(10,6) NOT NULL DEFAULT 0,
    "failReason" TEXT,
    "savedUrl" TEXT,
    "savedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ProductImageJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProductImageJob_companyId_createdAt_idx" ON "ProductImageJob"("companyId", "createdAt");
CREATE INDEX "ProductImageJob_status_createdAt_idx" ON "ProductImageJob"("status", "createdAt");
CREATE INDEX "ProductImageJob_savedUrl_idx" ON "ProductImageJob"("savedUrl");

ALTER TABLE "ProductImageJob" ADD CONSTRAINT "ProductImageJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductImageJob" ADD CONSTRAINT "ProductImageJob_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductImageJob" ADD CONSTRAINT "ProductImageJob_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductImageJob" ADD CONSTRAINT "ProductImageJob_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ProductImageJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;
