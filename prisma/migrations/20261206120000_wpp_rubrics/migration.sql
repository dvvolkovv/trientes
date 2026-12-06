-- Слайс DX: справочник рубрик занятий (ТЗ конструктора занятий, раздел «Справочник рубрик»).
-- Миграция аддитивная: ни одной строки не правит, у паспортов рубрика остаётся пустой —
-- «не указана», а не «прочая» (приписать направление задним числом значило бы угадать).

CREATE TYPE "RubricLevel" AS ENUM ('SECTION', 'DIRECTION', 'STYLE');

ALTER TYPE "AdminAction" ADD VALUE 'CREATE_RUBRIC';
ALTER TYPE "AdminAction" ADD VALUE 'UPDATE_RUBRIC';
ALTER TYPE "AdminAction" ADD VALUE 'ARCHIVE_RUBRIC';
ALTER TYPE "AdminAction" ADD VALUE 'RESTORE_RUBRIC';

CREATE TABLE "Rubric" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "level" "RubricLevel" NOT NULL,
  "parentId" TEXT,
  "names" JSONB NOT NULL,
  "naceCode" TEXT,
  "categoryKey" TEXT,
  "fieldKeys" TEXT[],
  "customFields" JSONB,
  "formats" TEXT[],
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Rubric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Rubric_slug_key" ON "Rubric"("slug");
CREATE INDEX "Rubric_level_sortOrder_idx" ON "Rubric"("level", "sortOrder");
CREATE INDEX "Rubric_parentId_sortOrder_idx" ON "Rubric"("parentId", "sortOrder");
CREATE INDEX "Rubric_archivedAt_idx" ON "Rubric"("archivedAt");

ALTER TABLE "Rubric" ADD CONSTRAINT "Rubric_parentId_fkey"
  FOREIGN KEY ("parentId") REFERENCES "Rubric"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Product" ADD COLUMN "rubricId" TEXT;
ALTER TABLE "Product" ADD COLUMN "rubricStyleIds" TEXT[];

CREATE INDEX "Product_rubricId_idx" ON "Product"("rubricId");

ALTER TABLE "Product" ADD CONSTRAINT "Product_rubricId_fkey"
  FOREIGN KEY ("rubricId") REFERENCES "Rubric"("id") ON DELETE SET NULL ON UPDATE CASCADE;
