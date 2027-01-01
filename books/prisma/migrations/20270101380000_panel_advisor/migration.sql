-- AlterTable
ALTER TABLE "PanelLink" ADD COLUMN     "advisor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PanelSession" ADD COLUMN     "advisor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PanelUser" ADD COLUMN     "advisor" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "PanelUser_userRef_advisor_idx" ON "PanelUser"("userRef", "advisor");

