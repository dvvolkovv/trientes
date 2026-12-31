-- Слайс KG: предприятие подключает Trientes Books.
ALTER TABLE "Company" ADD COLUMN "booksTenantId" TEXT;
ALTER TABLE "Company" ADD COLUMN "booksConnectedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Company_booksTenantId_key" ON "Company"("booksTenantId");
