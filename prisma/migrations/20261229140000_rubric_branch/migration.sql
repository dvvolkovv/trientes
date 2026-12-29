-- Слайс JR: ветка дерева рубрик. Прежние строки — услуги (справочник занятий DX).
CREATE TYPE "RubricBranch" AS ENUM ('GOODS', 'SERVICES');
ALTER TABLE "Rubric" ADD COLUMN "branch" "RubricBranch" NOT NULL DEFAULT 'SERVICES';
CREATE INDEX "Rubric_branch_level_idx" ON "Rubric"("branch", "level");
