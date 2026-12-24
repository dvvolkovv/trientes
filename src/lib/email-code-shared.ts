// Чистая мелочь кода из письма, нужная и браузеру: модуль без node:crypto,
// иначе клиентская сборка тянула бы серверный модуль (ловушка AY).
import { generateUsernameFromName, validateUsername } from "@/lib/username";

/** Сколько ждать до кнопки «прислать ещё раз». */
export const EMAIL_CODE_RESEND_MS = 60 * 1000;

/**
 * Ник, предложенный из почты: часть до «@», только знаки, которые разрешает
 * имя входа. Не вышло — «user»; занятость проверяется при заведении записи.
 */
export function suggestUsernameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "";
  const base = generateUsernameFromName(local.replace(/[.\-+]/g, "_")).replace(/_+/g, "_").replace(/^_|_$/g, "");
  const v = validateUsername(base);
  if (v.ok) return v.value;
  if (base.length > 0 && base.length < 3) return `${base}_user`.slice(0, 24);
  return "user";
}

