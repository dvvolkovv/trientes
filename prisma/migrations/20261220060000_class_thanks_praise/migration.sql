-- AlterTable
ALTER TABLE "ClassBooking" ADD COLUMN     "praiseById" TEXT,
ADD COLUMN     "praiseNote" TEXT,
ADD COLUMN     "praiseNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "praisedAt" TIMESTAMP(3),
ADD COLUMN     "thanksSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ClassBooking_status_thanksSentAt_idx" ON "ClassBooking"("status", "thanksSentAt");

-- AddForeignKey
ALTER TABLE "ClassBooking" ADD CONSTRAINT "ClassBooking_praiseById_fkey" FOREIGN KEY ("praiseById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

