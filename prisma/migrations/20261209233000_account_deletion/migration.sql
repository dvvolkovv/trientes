-- Слайс FG: право на удаление учётной записи.
--
-- Единственная связь на User с RESTRICT мешала удалить человека вовсе: журнал
-- решений платформы держал его строкой. Автор теперь снимается, а строка остаётся
-- (разбор — в спеке): имя сотрудника в журнале это персональные данные.
ALTER TABLE "AdminAuditLog" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "AdminAuditLog" DROP CONSTRAINT "AdminAuditLog_actorId_fkey";
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Запись каталога финтеха пережила модерацию и принадлежит сервису, а не человеку:
-- каскад снял бы её с витрины вместе с учёткой владельца.
ALTER TABLE "FintechCompany" DROP CONSTRAINT "FintechCompany_ownerUserId_fkey";
ALTER TABLE "FintechCompany" ADD CONSTRAINT "FintechCompany_ownerUserId_fkey"
  FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
