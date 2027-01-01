/**
 * Вход по ключу доступа — отпечатку пальца, лицу или ключу устройства (слайс LF,
 * ТЗ аналитика «Мобильная версия», пункт 5).
 *
 * Чистые правила без базы: их читают и двери, и тест.
 *
 * Решения, которые стоит помнить:
 * - **Ключ только дополняет вход, а не заменяет способ вернуть доступ.** Потерянный
 *   телефон не должен запирать учётку: почта, Taler ID и пароль остаются.
 * - **Подтверждение личности на устройстве обязательно** (`userVerification:
 *   "required"`): ключ без отпечатка или кода устройства — это «кто держит телефон»,
 *   то есть слабее пароля.
 * - **Второй фактор сотрудника ключ не заменяет.** Штамп `Session.mfaAt` ставит
 *   только код из приложения (BA): иначе у сотрудника было бы два разных правила
 *   того, что такое «показал фактор», и калитка кошелька (IZ) прочла бы одно из них.
 */

export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MAX_PASSKEYS = 10;
export const PASSKEY_NAME_MAX = 40;

export type ChallengeKind = "register" | "login";

/** Домен и адрес, от имени которых работает ключ. Ключ, заведённый на
 *  trientes.org, другому сайту не отдаётся — это свойство WebAuthn, а не наше. */
export function relyingParty(origin: string | undefined): { rpID: string; origin: string } {
  let url: URL;
  try {
    url = new URL(origin ?? "https://trientes.org");
  } catch {
    url = new URL("https://trientes.org");
  }
  return { rpID: url.hostname, origin: url.origin };
}

/** Имя ключа: слова человека, коротко и без управляющих знаков. Пусто — имя
 *  подставит устройство по подписи браузера (`defaultPasskeyName`). */
export function parsePasskeyName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.slice(0, PASSKEY_NAME_MAX);
}

/** Подсказка имени по подписи браузера: человек увидит её в списке и поправит. */
export function defaultPasskeyName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Linux/i.test(ua)) return "Linux";
  return "Passkey";
}

/** Вызов из присланного ответа браузера: `clientDataJSON` — base64url от JSON
 *  с полем `challenge`. Неразборчивое — `null`, то есть «вызова нет». */
export function challengeFromResponse(response: unknown): string | null {
  const data = (response as { response?: { clientDataJSON?: unknown } } | null)?.response?.clientDataJSON;
  if (typeof data !== "string" || data.length > 4096) return null;
  try {
    const json = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as { challenge?: unknown };
    return typeof json.challenge === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(json.challenge)
      ? json.challenge
      : null;
  } catch {
    return null;
  }
}

/** Номер ключа из ответа браузера — base64url, и только он. */
export function credentialIdFromResponse(response: unknown): string | null {
  const id = (response as { id?: unknown } | null)?.id;
  return typeof id === "string" && /^[A-Za-z0-9_-]{16,1400}$/.test(id) ? id : null;
}
