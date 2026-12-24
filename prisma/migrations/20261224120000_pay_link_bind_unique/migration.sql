-- Код привязки ссылки (С-8) и номер ссылки, уникальный на платформе (В-7).
ALTER TABLE "CompanyPayLink" ADD COLUMN "bindCode" TEXT;
ALTER TABLE "PersonalPayLink" ADD COLUMN "bindCode" TEXT;
ALTER TABLE "CompanyPayLinkPending" ADD COLUMN "bindCode" TEXT;
CREATE UNIQUE INDEX "CompanyPayLink_linkId_key" ON "CompanyPayLink"("linkId");
CREATE UNIQUE INDEX "PersonalPayLink_linkId_key" ON "PersonalPayLink"("linkId");
