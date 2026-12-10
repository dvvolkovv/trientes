-- Слайс FL: рабочий лист преподавателя (решение B2 разбора от 10 декабря).
-- Аддитивно и без бэкфилла: согласия прежних записей задним числом не выдаём
-- (прецеденты AR, DR, DV, EI), а живым блокировкам сторону не выдумываем — пустая
-- читается как «закрыл специалист», потому что до слайса закрыть мог только он.

-- 1. Согласие показать преподавателю имя вместо `@имени входа`. Поле у записи, а не у
-- человека: согласие относится к этому занятию и этой студии.
ALTER TABLE "ClassBooking" ADD COLUMN "nameSharedAt" TIMESTAMP(3);

-- 2. Сторона, закрывшая нитку: с четвёртой дверью разговор начинает и специалист, значит
-- закрыть вправе любая сторона, и слова у них разные.
ALTER TABLE "SpecialistThread" ADD COLUMN "blockedBySide" "SpecialistSide";

-- 3. Приватная заметка студии об ученике: одна на пару «предприятие × ученик».
CREATE TABLE "ClassStudentNote" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentUserId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassStudentNote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClassStudentNote_companyId_studentUserId_key" ON "ClassStudentNote"("companyId", "studentUserId");
CREATE INDEX "ClassStudentNote_studentUserId_idx" ON "ClassStudentNote"("studentUserId");

ALTER TABLE "ClassStudentNote"
  ADD CONSTRAINT "ClassStudentNote_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ученик: удаление его учётной записи уносит заметку (его персональные данные).
ALTER TABLE "ClassStudentNote"
  ADD CONSTRAINT "ClassStudentNote_studentUserId_fkey"
  FOREIGN KEY ("studentUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Автор снимается `SET NULL`: уборка AU уже упиралась в `RESTRICT` у `AdminAuditLog`.
ALTER TABLE "ClassStudentNote"
  ADD CONSTRAINT "ClassStudentNote_authorUserId_fkey"
  FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
