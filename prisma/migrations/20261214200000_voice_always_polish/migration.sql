-- Голосовой ввод с ИИ-правкой (слайс GJ): настройка «всегда править через ИИ».
-- Аддитивно, без бэкфилла: правка платная, и включать её за человека нельзя.
ALTER TABLE "User" ADD COLUMN "voiceAlwaysPolish" BOOLEAN NOT NULL DEFAULT false;
