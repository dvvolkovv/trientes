-- AlterTable
ALTER TABLE "PanelLink" ADD COLUMN     "manager" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PanelSession" ADD COLUMN     "manager" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PanelUser" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userRef" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "platformRole" "PanelRole" NOT NULL,
    "manager" BOOLEAN NOT NULL DEFAULT false,
    "roleCap" "PanelRole",
    "blockedAt" TIMESTAMP(3),
    "blockedBy" TEXT,
    "blockReason" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PanelUser_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PanelUser_tenantId_userRef_key" ON "PanelUser"("tenantId", "userRef");

-- AddForeignKey
ALTER TABLE "PanelUser" ADD CONSTRAINT "PanelUser_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Перенос: люди, уже входившие в панель (факт входа, а не выдуманное решение).
INSERT INTO "PanelUser" ("id", "tenantId", "userRef", "userName", "platformRole", "firstSeenAt", "lastSeenAt")
SELECT 'pu_' || md5(s."tenantId" || ':' || s."userRef"), s."tenantId", s."userRef",
       (ARRAY_AGG(s."userName" ORDER BY s."createdAt" DESC))[1],
       (ARRAY_AGG(s."role" ORDER BY s."createdAt" DESC))[1],
       MIN(s."createdAt"), MAX(s."createdAt")
FROM "PanelSession" s
GROUP BY s."tenantId", s."userRef";
