-- Слайс FJ: оценка преподавателя занятия — вторая ось отзыва (решение C1).
-- Аддитивно и без бэкфилла: прежним отзывам преподавателя задним числом не приписываем
-- (прецеденты AR, DR, DV, EI) — оценка это заявление человека, а не наш вывод.
ALTER TABLE "ProductReview" ADD COLUMN "instructorStars" INTEGER;
ALTER TABLE "ProductReview" ADD COLUMN "instructorUserId" TEXT;

CREATE INDEX "ProductReview_instructorUserId_idx" ON "ProductReview"("instructorUserId");

-- Связь рвётся, а не каскадит: удалённая учётная запись преподавателя не должна уносить
-- отзыв о занятии (правило FG), а обезличенная оценка ни в чьей средней не считается.
ALTER TABLE "ProductReview"
  ADD CONSTRAINT "ProductReview_instructorUserId_fkey"
  FOREIGN KEY ("instructorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
