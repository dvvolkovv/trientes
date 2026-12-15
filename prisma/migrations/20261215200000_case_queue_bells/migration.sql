-- Два повода звонка, которых у слоя дел не было: «заявка пришла в очередь» и
-- «дело ждёт второй подписи». Правка аддитивная: прежние значения не трогаются,
-- старым звонкам задним числом ничего не приписывается.
ALTER TYPE "AdminNotificationKind" ADD VALUE IF NOT EXISTS 'CASE_OPENED';
ALTER TYPE "AdminNotificationKind" ADD VALUE IF NOT EXISTS 'CASE_READY_FOR_APPROVAL';
