/**
 * Права на медиа: согласие при загрузке и разбор жалобы правообладателя (ТЗ ядра 12.7,
 * слайс EK).
 *
 * Модуль чистый — правила видны тестом без сервера и без базы (тот же приём, что у
 * жалоб на точки и на паспорт).
 */

/**
 * Версия согласия. Текст живёт в самой галочке, а не на странице правил, которой в
 * проекте не существует (решение DH: ссылка «на правила» была бы обманкой). Версия
 * пишется, чтобы будущая страница могла сослаться на то, с чем человек согласился.
 */
export const MEDIA_CONSENT_VERSION = "media-1";

/**
 * Корни, где лежит загруженное участниками **публичное** медиа.
 *
 * Логотипы, аватары, фото точек и логотипы карточек монет сюда не входят: жалоба на
 * логотип — спор о знаке предприятия, а не о файле, и она идёт жалобой на сам объект
 * (AQ для точки, BB/EH для паспорта) с надзором AR в конце.
 */
export const COVERED_PREFIXES = ["/uploads/products/", "/uploads/ads/", "/course-media/"];

/** Расширения, которые мы вообще записываем. `svg` среди них нет (правило BB). */
const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "mp4", "mp3", "m4a", "ogg", "wav", "pdf"];

export const CLAIM_NAME_MAX = 120;
export const CLAIM_STATEMENT_MIN = 20;
export const CLAIM_STATEMENT_MAX = 2000;
/** Жалоб с одного адреса в сутки. Пять — не норма, а сторож (приём BC). */
export const CLAIMS_PER_IP_PER_DAY = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const BASES = ["OWN_PHOTO", "OWN_VIDEO", "OWN_AUDIO", "TRADEMARK", "OTHER"] as const;
export type MediaClaimBasisKey = (typeof BASES)[number];

/**
 * Адрес материала → путь внутри нашей выдачи.
 *
 * Разбираем **парсером адресов, а не строкой** (правило CP): «начинается на
 * https://trientes.org/uploads/» читает `https://trientes.org@evil.example/uploads/x.jpg`
 * как наш адрес, а `URL` — как логин на чужом хосте. Подпись ссылки урока (`?md5=…`)
 * отбрасывается: материал — файл, а не ссылка на него.
 */
export function coveredMediaPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;

  let pathname: string;
  if (/^https?:\/\//i.test(s)) {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      return null;
    }
    const host = u.hostname.toLowerCase();
    if (host !== "trientes.org" && host !== "www.trientes.org") return null;
    pathname = u.pathname;
  } else if (s.startsWith("/")) {
    try {
      pathname = new URL(s, "https://trientes.org").pathname;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  // Наши имена — hex с расширением; доля процентов в адресе означает, что путь чужой
  // или подобран, и раскодировать его мы не станем (вторая нормализация разошлась бы
  // с первой — правило CP).
  if (pathname.includes("%") || pathname.includes("..")) return null;
  if (!COVERED_PREFIXES.some((p) => pathname.startsWith(p))) return null;

  const name = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  if (!EXTENSIONS.includes(name.slice(dot + 1).toLowerCase())) return null;

  return pathname;
}

export type ClaimReject =
  | "path_unknown"
  | "name_required"
  | "email_invalid"
  | "basis_invalid"
  | "statement_required"
  | "statement_too_long"
  | "signature_required"
  | "declaration_required";

export type ParsedClaim = {
  path: string;
  claimantName: string;
  claimantEmail: string;
  claimantOrg: string | null;
  basis: MediaClaimBasisKey;
  statement: string;
  signature: string;
};

/**
 * Разбор жалобы. Жалоба — заявление под свою ответственность, а не нажатие: без имени,
 * способа связи, довода словами, подписи и отметки о согласии она не принимается вовсе.
 * Это и есть первый из четырёх охранников от злоупотребления (остальные — капча,
 * суточный потолок и «уже скрытый материал второй жалобы не принимает»).
 */
export function parseClaimInput(input: {
  path?: unknown;
  name?: unknown;
  email?: unknown;
  org?: unknown;
  basis?: unknown;
  statement?: unknown;
  signature?: unknown;
  declaration?: unknown;
}): { ok: true; value: ParsedClaim } | { ok: false; reason: ClaimReject } {
  const path = coveredMediaPath(input.path);
  if (!path) return { ok: false, reason: "path_unknown" };

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > CLAIM_NAME_MAX) return { ok: false, reason: "name_required" };

  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > CLAIM_NAME_MAX) {
    return { ok: false, reason: "email_invalid" };
  }

  const basis = BASES.find((b) => b === input.basis);
  if (!basis) return { ok: false, reason: "basis_invalid" };

  const statement = typeof input.statement === "string" ? input.statement.trim() : "";
  if (statement.length < CLAIM_STATEMENT_MIN) return { ok: false, reason: "statement_required" };
  if (statement.length > CLAIM_STATEMENT_MAX) return { ok: false, reason: "statement_too_long" };

  const signature = typeof input.signature === "string" ? input.signature.trim() : "";
  if (signature.length < 2 || signature.length > CLAIM_NAME_MAX) {
    return { ok: false, reason: "signature_required" };
  }

  if (input.declaration !== true && input.declaration !== "1" && input.declaration !== "true") {
    return { ok: false, reason: "declaration_required" };
  }

  const orgRaw = typeof input.org === "string" ? input.org.trim() : "";

  return {
    ok: true,
    value: {
      path,
      claimantName: name,
      claimantEmail: email,
      claimantOrg: orgRaw.length ? orgRaw.slice(0, CLAIM_NAME_MAX) : null,
      basis,
      statement,
      signature,
    },
  };
}

/** Согласие на права при загрузке. Нет флага — дверь закрыта (правило BE). */
export function rightsConfirmed(raw: unknown): boolean {
  return raw === true || raw === "1" || raw === "true" || raw === "on";
}

/**
 * Запись списка кадров без одного пути. Порядок остальных сохраняется, номер убранного
 * возвращается — возврат точный, а не «как-нибудь» (приём `pendingPayload` в CC).
 */
export function withoutPath<T extends { url?: unknown }>(
  rows: unknown,
  path: string,
): { kept: T[]; removed: { index: number; entry: T }[] } {
  if (!Array.isArray(rows)) return { kept: [], removed: [] };
  const kept: T[] = [];
  const removed: { index: number; entry: T }[] = [];
  rows.forEach((row, index) => {
    const r = (row ?? {}) as T;
    if (typeof r.url === "string" && r.url === path) removed.push({ index, entry: r });
    else kept.push(r);
  });
  return { kept, removed };
}

/** Возврат кадра на его место; список изменился — в конец (и это сказано словами). */
export function insertAt<T>(rows: T[], index: number, entry: T): T[] {
  const out = rows.slice();
  if (index >= 0 && index <= out.length) out.splice(index, 0, entry);
  else out.push(entry);
  return out;
}
