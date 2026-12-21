-- Домашнее задание после занятия (слайс HS). Аддитивно, без бэкфилла: заданий не было,
-- и приписать их задним числом значило бы придумать факт (прецеденты AR, DR, DV, EI).
CREATE TABLE "ClassHomework" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "linkUrl" TEXT,
    "attachments" JSONB,
    "toGroup" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClassHomework_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassHomeworkTask" (
    "id" TEXT NOT NULL,
    "homeworkId" TEXT NOT NULL,
    "studentUserId" TEXT NOT NULL,
    "bookingId" TEXT,
    "messageId" TEXT,
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClassHomeworkTask_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClassHomework_slotId_createdAt_idx" ON "ClassHomework"("slotId", "createdAt");
CREATE INDEX "ClassHomework_companyId_createdAt_idx" ON "ClassHomework"("companyId", "createdAt");
CREATE UNIQUE INDEX "ClassHomeworkTask_messageId_key" ON "ClassHomeworkTask"("messageId");
CREATE UNIQUE INDEX "ClassHomeworkTask_homeworkId_studentUserId_key" ON "ClassHomeworkTask"("homeworkId", "studentUserId");
CREATE INDEX "ClassHomeworkTask_studentUserId_doneAt_idx" ON "ClassHomeworkTask"("studentUserId", "doneAt");

ALTER TABLE "ClassHomework" ADD CONSTRAINT "ClassHomework_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "ClassSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassHomework" ADD CONSTRAINT "ClassHomework_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassHomework" ADD CONSTRAINT "ClassHomework_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClassHomeworkTask" ADD CONSTRAINT "ClassHomeworkTask_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "ClassHomework"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassHomeworkTask" ADD CONSTRAINT "ClassHomeworkTask_studentUserId_fkey" FOREIGN KEY ("studentUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassHomeworkTask" ADD CONSTRAINT "ClassHomeworkTask_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "ClassBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClassHomeworkTask" ADD CONSTRAINT "ClassHomeworkTask_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SpecialistMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
