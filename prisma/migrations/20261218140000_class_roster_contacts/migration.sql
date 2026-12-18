-- Слайс GZ: карточки учеников в группе — контакты по согласию, напоминание рукой,
-- рассылка группе. Миграция аддитивная, без бэкфилла: согласий не было, и приписать их
-- задним числом значило бы придумать факт (прецеденты AR, DR, DV, EI).

ALTER TABLE "ClassBooking" ADD COLUMN "manualRemindedAt" TIMESTAMP(3);
ALTER TABLE "ClassSlot" ADD COLUMN "groupMessageAt" TIMESTAMP(3);

CREATE TABLE "StudentContactShare" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentUserId" TEXT NOT NULL,
    "sharedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "requestedAt" TIMESTAMP(3),
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudentContactShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StudentContactShare_companyId_studentUserId_key"
    ON "StudentContactShare"("companyId", "studentUserId");
CREATE INDEX "StudentContactShare_studentUserId_idx"
    ON "StudentContactShare"("studentUserId");

ALTER TABLE "StudentContactShare" ADD CONSTRAINT "StudentContactShare_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentContactShare" ADD CONSTRAINT "StudentContactShare_studentUserId_fkey"
    FOREIGN KEY ("studentUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentContactShare" ADD CONSTRAINT "StudentContactShare_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
