import { customFetch } from "next-auth";
import type { OIDCConfig } from "next-auth/providers";

/**
 * Вход через Taler ID (OIDC, https://talerid.io/ui/oauth-guide.html).
 *
 * Издатель — прод `api.talerid.io`: адреса берутся из его discovery, а `iss`
 * в ответе авторизации сверяется с ним же. У `id.taler.tirol` издатель другой,
 * поэтому весь вход идёт через один хост.
 */
export const TALER_ID_ISSUER = "https://api.talerid.io/oauth";

/**
 * Только набор по умолчанию: самозаведённый клиент получает ровно его, а
 * `phone`, `kyc`, `wallet` Taler ID отклонит, хоть они и есть в discovery.
 */
const SCOPE = "openid profile email";

/** Наш ли это запрос метаданных: правим **только** его, токен и профиль не трогаем. */
export function isDiscoveryUrl(input: string): boolean {
  try {
    const u = new URL(input);
    return (
      u.origin === new URL(TALER_ID_ISSUER).origin &&
      u.pathname.endsWith("/.well-known/openid-configuration")
    );
  } catch {
    return false;
  }
}

/**
 * Снять обещание про `iss` из метаданных Taler ID.
 *
 * Его discovery объявляет `authorization_response_iss_parameter_supported: true`, а ответ
 * авторизации этого параметра **не несёт** (живая проверка 23.12.2026) — и `oauth4webapi`
 * верно обрывает вход по RFC 9207: «response parameter "iss" (issuer) missing». В журнале
 * веба 62 таких обрыва с 6 декабря, то есть вход через Taler ID не работал у живых людей.
 *
 * Снимаем ровно одно неверное поле, а не проверку: пришедший `iss` библиотека всё так же
 * сверяет с издателем (`if (iss && iss !== as.issuer) throw`). Адреса остаются их — переезд
 * мы переживём, в отличие от пришпиленных у себя (болезнь AU). Починят у себя — снимать
 * станет нечего, и это правило можно будет убрать.
 */
export function stripIssPromise(meta: unknown): unknown {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return meta;
  const out = { ...(meta as Record<string, unknown>) };
  delete out.authorization_response_iss_parameter_supported;
  return out;
}

/**
 * Тот же `fetch`, но метаданные отдаются без обещания про `iss`.
 *
 * Чужой ответ не разбираем на догадках: не JSON и не удачный ответ отдаём как есть
 * (fail-open — иначе сбой чтения запирал бы вход вовсе, правило AR).
 */
async function talerIdFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!res.ok || !isDiscoveryUrl(url)) return res;
  try {
    const meta = await res.clone().json();
    return Response.json(stripIssPromise(meta), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return res;
  }
}

export type TalerIdProfile = {
  sub: string;
  name?: string | null;
  email?: string | null;
  email_verified?: boolean;
};

/**
 * Провайдер Taler ID; null — клиент не заведён, и кнопки входа нет.
 *
 * Профиль читается из `/oauth/me`, а не из id_token: Taler ID кладёт имя и
 * почту только в userinfo, в id_token при `response_type=code` один `sub`.
 *
 * Почта берётся, только если Taler ID её подтвердил. Неподтверждённая почта
 * могла бы привязать чужой аккаунт с тем же адресом (связывание по почте
 * включено) или дать роль владельца через `ADMIN_WHITELIST`, поэтому такой
 * человек получает аккаунт без почты.
 */
export function talerIdProvider(
  env: Record<string, string | undefined> = process.env,
): OIDCConfig<TalerIdProfile> | null {
  const clientId = env.TALERID_CLIENT_ID?.trim();
  const clientSecret = env.TALERID_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    id: "talerid",
    name: "Taler ID",
    type: "oidc",
    issuer: TALER_ID_ISSUER,
    clientId,
    clientSecret,
    authorization: { params: { scope: SCOPE } },
    checks: ["pkce", "state", "nonce"],
    idToken: false,
    allowDangerousEmailAccountLinking: true,
    // Метаданные читаем у них, но без неверного обещания про `iss` (см. выше).
    [customFetch]: talerIdFetch,
    profile(profile) {
      const email =
        profile.email_verified === true && profile.email ? profile.email.toLowerCase() : null;
      return { id: profile.sub, name: profile.name ?? null, email, image: null };
    },
  };
}
