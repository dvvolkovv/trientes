/**
 * Онлайн live: ссылка на трансляцию, правило её раскрытия, платформа и время
 * напоминания (слайс DZ). Спека
 * `docs/superpowers/specs/2026-12-06-wpp-online-live-design.md`.
 *
 * Модуль чистый, без Prisma: правило раскрытия обязано быть одним и тем же у экрана
 * кабинета, у страницы билета и у прогона напоминаний — вторая копия разошлась бы с
 * первой (прецеденты `canTransition` BF и `offerVisible` BC).
 */

/** За сколько минут до начала ссылка раскрывается, если продавец не назвал своё число. */
export const LIVE_OPENS_DEFAULT_MIN = 15;
/** Ноль — «ровно к началу»; сутки — верх разумного: раньше ссылка просто не нужна. */
export const LIVE_OPENS_MIN = 0;
export const LIVE_OPENS_MAX = 1440;
/**
 * Сколько ссылка живёт после конца занятия. Эфир задерживается, а постоянная комната без
 * закрытия была бы вечным пропуском по одной старой записи.
 */
export const LIVE_CLOSES_AFTER_MIN = 30;
/** Очное занятие: до студии надо доехать. */
export const REMIND_ONSITE_MIN = 120;
/** Онлайн: письмо уходит вместе со ссылкой, но не позже чем за десять минут. */
export const REMIND_ONLINE_MIN = 10;
/** Окно выборки прогона: самое раннее напоминание из двух. */
export const REMIND_WINDOW_MIN = Math.max(REMIND_ONSITE_MIN, REMIND_ONLINE_MIN);
export const MAX_LIVE_PLATFORM_NAME = 60;
export const MAX_LIVE_URL = 500;

/**
 * Платформы — **имена собственные**, поэтому реестр в коде не тянет за собой прозу на
 * двенадцати языках (решение AU о названиях магазинов приложений), а значит деление
 * «дерево в базе, слова в коде» из DX тут не нужно: метка и есть название.
 *
 * Видеозвонка Trientes в списке нет намеренно: такой службы в проекте не существует, и
 * строка в списке была бы обещанием (правило BI «обманка хуже отказа»).
 */
export const LIVE_PLATFORMS = [
  { key: "zoom", label: "Zoom" },
  { key: "meet", label: "Google Meet" },
  { key: "teams", label: "Microsoft Teams" },
  { key: "youtube", label: "YouTube Live" },
  { key: "telegram", label: "Telegram" },
  { key: "whereby", label: "Whereby" },
  { key: "jitsi", label: "Jitsi Meet" },
  /** Чего в списке нет — своё название от продавца (приём своей рубрики BV и оси DT). */
  { key: "other", label: "" },
] as const;

export type LivePlatformKey = (typeof LIVE_PLATFORMS)[number]["key"];

export function isLivePlatform(v: unknown): v is LivePlatformKey {
  return typeof v === "string" && LIVE_PLATFORMS.some((p) => p.key === v);
}

/**
 * Название платформы словами. Своё название показывается **как есть** — его написал
 * человек, и переводить его нечем (правило журнала «незнакомый код читается как есть»).
 */
export function livePlatformLabel(
  platform: string | null,
  custom: string | null,
): string | null {
  if (!platform) return null;
  if (platform === "other") return (custom ?? "").trim() || null;
  return LIVE_PLATFORMS.find((p) => p.key === platform)?.label ?? null;
}

export type LiveInput = {
  platform: string | null;
  platformCustom: string | null;
  url: string | null;
  opensMin: string | null;
};

export type LiveValue = {
  platform: LivePlatformKey | null;
  platformCustom: string | null;
  url: string | null;
  opensMin: number | null;
};

/**
 * Причины отказа — списком, а не только типом: тест границы требует подпись каждой из
 * них (приём `AD_DIFF_FIELDS` в CE), иначе новая причина вышла бы на экран кодом.
 */
export const LIVE_REASONS = [
  "platform_invalid",
  "platform_name_required",
  "live_url_invalid",
  "opens_invalid",
] as const;
export type LiveReason = (typeof LIVE_REASONS)[number];

/**
 * Разбор полей трансляции.
 *
 * Адрес разбирается **парсером адресов**, а не регуляркой по строке (правило CP:
 * `https://trientes.org@evil.example/` регулярка читает как наш адрес), и только
 * `https`: ссылку человек открывает в браузере, а эфир по `http` — это чужой пароль от
 * комнаты в открытом виде. Живости эфира не проверяем запросом: ссылку открывает человек,
 * а серверный запрос на чужой адрес это своя дыра (разбор CO).
 */
export function validateLive(input: LiveInput): { ok: true; value: LiveValue } | { ok: false; reason: LiveReason } {
  const rawPlatform = (input.platform ?? "").trim();
  let platform: LivePlatformKey | null = null;
  if (rawPlatform) {
    if (!isLivePlatform(rawPlatform)) return { ok: false, reason: "platform_invalid" };
    platform = rawPlatform;
  }

  let platformCustom: string | null = null;
  if (platform === "other") {
    const name = (input.platformCustom ?? "").trim().slice(0, MAX_LIVE_PLATFORM_NAME);
    // «Другая платформа» без названия не говорит ничего: покупателю надо знать, что
    // поставить до начала занятия.
    if (name.length < 2) return { ok: false, reason: "platform_name_required" };
    platformCustom = name;
  }

  const rawUrl = (input.url ?? "").trim();
  let url: string | null = null;
  if (rawUrl) {
    if (rawUrl.length > MAX_LIVE_URL) return { ok: false, reason: "live_url_invalid" };
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { ok: false, reason: "live_url_invalid" };
    }
    if (parsed.protocol !== "https:") return { ok: false, reason: "live_url_invalid" };
    url = rawUrl;
  }

  const rawOpens = (input.opensMin ?? "").trim();
  let opensMin: number | null = null;
  if (rawOpens) {
    if (!/^\d{1,5}$/.test(rawOpens)) return { ok: false, reason: "opens_invalid" };
    const n = Number(rawOpens);
    if (n < LIVE_OPENS_MIN || n > LIVE_OPENS_MAX) return { ok: false, reason: "opens_invalid" };
    opensMin = n;
  }

  return { ok: true, value: { platform, platformCustom, url, opensMin } };
}

/** За сколько минут раскрывается: своё число продавца или умолчание. */
export function opensMinutesOf(offer: { liveOpensMin: number | null } | null | undefined): number {
  const own = offer?.liveOpensMin;
  return typeof own === "number" && own >= LIVE_OPENS_MIN && own <= LIVE_OPENS_MAX ? own : LIVE_OPENS_DEFAULT_MIN;
}

/**
 * Какая ссылка у занятия: своя у слота сильнее комнаты продавца. Два разных факта — два
 * места, и приоритет назван здесь один раз.
 */
export function liveUrlOf(
  slot: { liveUrl: string | null },
  offer: { liveUrl: string | null } | null | undefined,
): string | null {
  const own = (slot.liveUrl ?? "").trim();
  if (own) return own;
  return (offer?.liveUrl ?? "").trim() || null;
}

export type LiveAccessState =
  /** Не онлайн-занятие — ссылке взяться негде. */
  | "not_online"
  /** Продавец ссылку не назвал. Честная строка, а не молчание (правило BN). */
  | "no_link"
  /** Занятие или запись отменены: ссылка не причитается. */
  | "cancelled"
  /** Рано: названо время, когда откроется. */
  | "early"
  /** Окно открыто — вот ссылка. */
  | "open"
  /** Занятие кончилось: комната больше не пропуск. */
  | "ended";

export type LiveAccess =
  | { state: Exclude<LiveAccessState, "open" | "early">; url?: undefined; opensAt?: undefined }
  | { state: "early"; url?: undefined; opensAt: Date }
  | { state: "open"; url: string; opensAt: Date };

/**
 * Раскрывать ли ссылку. Правило одно на кабинет записавшегося, страницу билета и прогон
 * напоминаний.
 *
 * Вызывающий обязан сам убедиться, что это **владелец живой записи**: ссылка на платную
 * трансляцию есть сама услуга, и отданная наружу она делает оплату бессмысленной.
 */
export function liveAccess(
  slot: {
    online: boolean;
    status: "SCHEDULED" | "CANCELLED";
    startsAt: Date;
    endsAt: Date;
    liveUrl: string | null;
  },
  offer: { liveUrl: string | null; liveOpensMin: number | null } | null | undefined,
  booking: { status: "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW" },
  now: Date,
): LiveAccess {
  if (!slot.online) return { state: "not_online" };
  if (slot.status === "CANCELLED" || booking.status === "CANCELLED") return { state: "cancelled" };
  const url = liveUrlOf(slot, offer);
  if (!url) return { state: "no_link" };

  const opensAt = new Date(slot.startsAt.getTime() - opensMinutesOf(offer) * 60_000);
  const closesAt = new Date(slot.endsAt.getTime() + LIVE_CLOSES_AFTER_MIN * 60_000);
  if (now.getTime() < opensAt.getTime()) return { state: "early", opensAt };
  if (now.getTime() > closesAt.getTime()) return { state: "ended" };
  return { state: "open", url, opensAt };
}

/**
 * Когда напоминать о занятии. Повод один, а время зависит от вида: очно — заранее, чтобы
 * доехать; онлайн — в момент раскрытия ссылки, чтобы письмо несло саму ссылку. Два
 * письма об одном занятии это спам (правила BG, BP, BQ).
 */
export function reminderAt(
  slot: { online: boolean; startsAt: Date },
  offer: { liveOpensMin: number | null } | null | undefined,
): Date {
  const before = slot.online
    ? Math.max(opensMinutesOf(offer), REMIND_ONLINE_MIN)
    : REMIND_ONSITE_MIN;
  return new Date(slot.startsAt.getTime() - before * 60_000);
}

/** Пора ли напоминать. Начавшееся занятие напоминания не получает: догонять поздно. */
export function reminderDue(
  slot: { online: boolean; status: "SCHEDULED" | "CANCELLED"; startsAt: Date },
  offer: { liveOpensMin: number | null } | null | undefined,
  now: Date,
): boolean {
  if (slot.status !== "SCHEDULED") return false;
  if (slot.startsAt.getTime() <= now.getTime()) return false;
  return reminderAt(slot, offer).getTime() <= now.getTime();
}
