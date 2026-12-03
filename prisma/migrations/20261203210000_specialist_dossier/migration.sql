-- CreateEnum
CREATE TYPE "DossierAccessStatus" AS ENUM ('REQUESTED', 'GRANTED', 'DENIED', 'REVOKED');

-- CreateEnum
CREATE TYPE "DossierScope" AS ENUM ('ALL', 'SELECTED');

-- CreateTable
CREATE TABLE "SpecialistDocument" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "kindCustom" TEXT,
    "title" TEXT,
    "fileName" TEXT,
    "filename" TEXT,
    "size" INTEGER,
    "mime" TEXT,
    "linkUrl" TEXT,
    "issuer" TEXT,
    "issuedOn" TIMESTAMP(3),
    "expiresOn" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpecialistDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DossierAccess" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "specialistUserId" TEXT NOT NULL,
    "status" "DossierAccessStatus" NOT NULL DEFAULT 'REQUESTED',
    "scope" "DossierScope" NOT NULL DEFAULT 'ALL',
    "requestedById" TEXT,
    "note" TEXT,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "DossierAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DossierAccessDocument" (
    "id" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,

    CONSTRAINT "DossierAccessDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DossierView" (
    "id" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "viewerUserId" TEXT,
    "documentId" TEXT,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "count" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "DossierView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SpecialistDocument_userId_sortOrder_idx" ON "SpecialistDocument"("userId", "sortOrder");

-- CreateIndex
CREATE INDEX "DossierAccess_specialistUserId_status_idx" ON "DossierAccess"("specialistUserId", "status");

-- CreateIndex
CREATE INDEX "DossierAccess_companyId_status_idx" ON "DossierAccess"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DossierAccess_companyId_specialistUserId_key" ON "DossierAccess"("companyId", "specialistUserId");

-- CreateIndex
CREATE UNIQUE INDEX "DossierAccessDocument_accessId_documentId_key" ON "DossierAccessDocument"("accessId", "documentId");

-- CreateIndex
CREATE INDEX "DossierView_accessId_lastAt_idx" ON "DossierView"("accessId", "lastAt");

-- AddForeignKey
ALTER TABLE "SpecialistDocument" ADD CONSTRAINT "SpecialistDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierAccess" ADD CONSTRAINT "DossierAccess_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierAccess" ADD CONSTRAINT "DossierAccess_specialistUserId_fkey" FOREIGN KEY ("specialistUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierAccess" ADD CONSTRAINT "DossierAccess_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierAccessDocument" ADD CONSTRAINT "DossierAccessDocument_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "DossierAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierAccessDocument" ADD CONSTRAINT "DossierAccessDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SpecialistDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierView" ADD CONSTRAINT "DossierView_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "DossierAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierView" ADD CONSTRAINT "DossierView_viewerUserId_fkey" FOREIGN KEY ("viewerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierView" ADD CONSTRAINT "DossierView_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SpecialistDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

