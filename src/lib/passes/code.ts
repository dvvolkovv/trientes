/**
 * Код активации и предъявитель QR (слайс DJ).
 *
 * Код диктуют по телефону и набирают пальцем, поэтому алфавит без похожих знаков: нет
 * `0`/`O`, `1`/`I`/`L`. В базе — только sha256 плюс первые знаки для опознания продавцом
 * (приём ключа API в CL): дамп таблицы не должен давать чужой абонемент. Повторная
 * отправка письма выдаёт **новый** код и гасит прежний (прецедент сброса пароля).
 *
 * Ссылка QR — тоже предъявитель, как билет DI и копия чека CK.
 */
import { createHash, createHmac, randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const GROUP = 4;
const GROUPS = 2;

/** `TRN-XXXX-XXXX`: 31^8 ≈ 8,5e11 вариантов при одном попадании на абонемент. */
export function generateActivationCode(): string {
  const parts: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let part = "";
    for (let i = 0; i < GROUP; i++) part += ALPHABET[randomInt(ALPHABET.length)];
    parts.push(part);
  }
  return `TRN-${parts.join("-")}`;
}

/**
 * Приведение набранного к виду хранения: регистр, пробелы, дефисы и приставка `TRN`
 * человеку прощаются — отказ «код не подходит» из-за формы набора был бы нашей виной.
 *
 * А вот похожих знаков **не подменяем**: алфавит и выбран так, чтобы их не было вовсе
 * (`0`/`O`, `1`/`I`/`L` в коде не встречаются), и догадка «вы, наверное, имели в виду
 * другую букву» могла бы привести к чужому абонементу. Негодный знак — отказ словом.
 */
export function normalizeActivationCode(raw: string): string | null {
  const squeezed = raw
    .toUpperCase()
    .replace(/[\s_\u2013\u2014-]/g, "")
    .replace(/^TRN/, "");
  if (squeezed.length !== GROUP * GROUPS) return null;
  for (const ch of squeezed) if (!ALPHABET.includes(ch)) return null;
  return `TRN-${squeezed.slice(0, GROUP)}-${squeezed.slice(GROUP)}`;
}

export function hashActivationCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** Первые знаки для опознания продавцом: «тот, что начинается на TRN-7KQ». */
export function activationPrefix(code: string): string {
  return code.slice(0, 7);
}

/**
 * Токен карточки **не хранится вовсе** — он выводится из номера записи и секрета
 * приложения. Это главное решение карточки: она пропуск, его показывают в зале каждый
 * раз, и значит адрес обязан быть постоянным — перевыпуск при каждом показе (как у
 * билета DI) сделал бы бесполезным скриншот, сделанный до подвала без сети. Хранить
 * токен открытым нельзя: дамп таблицы давал бы чужие карточки с именем и историей.
 * Вывод из секрета снимает обе беды: в базе остаётся только `sha256` для поиска.
 *
 * Секрет — тот же, которым подписаны капча (AR) и токен CSRF (CP): своей переменной не
 * заводим, иначе при переносе машины о ней забудут и **все** карточки перестанут
 * открываться разом, тогда как без `AUTH_SECRET` не работает и вход.
 */
function tokenKey(): string {
  const value = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is required to derive pass tokens");
  return value;
}

/**
 * Поколение входит в вывод (слайс HR): передача владения поднимает его, и прежняя ссылка
 * гаснет. Поколение 1 даёт прежний адрес — карточки, выпущенные до слайса, открываются как
 * открывались, и бэкфилла не требуется.
 *
 * Параметр **обязателен нарочно**: забытый вызов должен падать на сборке, а не тихо выдавать
 * ссылку прежнего владельца (правило обязательного раздела у `canWrite` в BE).
 */
export function passTokenFor(passId: string, tokenGen: number): string {
  const payload = tokenGen > 1 ? `pass-token-v1:${passId}#${tokenGen}` : `pass-token-v1:${passId}`;
  return createHmac("sha256", tokenKey()).update(payload).digest("base64url");
}

export function hashPassToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function origin(): string {
  return (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
}

/** Адрес страницы-предъявителя: его и несёт QR на карточке. */
export function passCheckUrl(locale: string, token: string): string {
  return `${origin()}/${locale}/pass/${token}`;
}

/** Ссылка из письма: страница активации с подставленным кодом; нажать всё равно надо. */
export function passActivateUrl(locale: string, code: string): string {
  return `${origin()}/${locale}/pass/activate?code=${encodeURIComponent(code)}`;
}
