/**
 * Разрешение производителя на продажу (ТЗ WPP 9.2), слайс EF — чистые правила, без Prisma.
 * Спека `docs/superpowers/specs/2026-12-07-wpp-seller-access-design.md`.
 *
 * Подключение продавца к паспорту мира до этого слайса шло **без всякого разрешения**:
 * `saveOffer` заводил цену любому залистованному предприятию, а хозяин паспорта узнавал о
 * новом продавце уведомлением — то есть после того, как чужая цена встала на его карточку.
 *
 * Умолчание остаётся **открытым**, а не «по заявке», как в ТЗ: открытый доступ в проде с
 * слайса BB, на нём стоит наполнение каталога, и менять политику каталога молча нельзя.
 * Режим включает хозяин паспорта для себя — дословно приём EE («очередь появляется
 * назначением»).
 */

export const SELLER_ACCESS_MODES = ["OPEN", "ON_REQUEST", "AUTHORIZED"] as const;
export type SellerAccessMode = (typeof SELLER_ACCESS_MODES)[number];

export function isSellerAccessMode(raw: unknown): raw is SellerAccessMode {
  return typeof raw === "string" && (SELLER_ACCESS_MODES as readonly string[]).includes(raw);
}

/** Сторожа, а не нормы. */
export const MAX_DEALERS = 200;
export const MAX_REQUEST_NOTE = 1000;
export const MAX_CONDITIONS = 2000;
/** Порог причины отказа в проекте — три знака: «нет» без причины через год не значит ничего. */
export const MIN_REASON = 3;

export function reasonOk(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim().length >= MIN_REASON;
}

export type AccessProduct = {
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  /** Пусто — черновик. */
  publishedAt: Date | null;
  sellerAccess: SellerAccessMode;
};

/**
 * Кто распоряжается доступом к этому паспорту: хозяин, а у черновика — завёдшее его
 * предприятие. У **опубликованного бесхозного** паспорта — никто: там и так правит любое
 * залистованное предприятие (правило BB), и дать любому из них закрыть подключение
 * остальных значило бы вручить оружие против конкурента (дословно разбор `lifecycleActor`
 * в DV и `canInviteMembers` в ED).
 */
export function sellerAccessActor(product: {
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  publishedAt: Date | null;
  /** Режим здесь не нужен: правило зовут и те, кто выбирает из базы только эти три поля. */
  sellerAccess?: SellerAccessMode;
}): string | null {
  if (product.ownerCompanyId) return product.ownerCompanyId;
  if (!product.publishedAt) return product.createdByCompanyId;
  return null;
}

/** Режим вообще что-то значит только там, где есть кому распоряжаться. */
export function sellerAccessApplies(product: AccessProduct): boolean {
  return sellerAccessActor(product) !== null;
}

export type AccessRequestRow = {
  status: "PENDING" | "APPROVED" | "REJECTED";
  decisionReason: string | null;
  conditions: string | null;
  revokedAt: Date | null;
  revokeReason: string | null;
};

/**
 * Что продавцу доступно сейчас.
 *
 * - `allow` — подключайся (сам стюард, открытый режим, одобренная заявка, дилер);
 * - `request` — нужно попросить разрешение, дверь открыта;
 * - `pending` — заявка у производителя, срока ответа нет (так в ТЗ: «если владелец
 *   молчит, запрос остаётся в ожидании, продавец видит статус»);
 * - `rejected` — отказано с причиной; попросить снова можно (отказ навсегда означал бы,
 *   что одно «нет» закрывает товар на годы — прецедент `claimBlockedBy` в AY);
 * - `revoked` — разрешение было и отозвано, с причиной;
 * - `deny` — режим «только авторизованные», а продавца нет в списке дилеров: ТЗ требует
 *   автоотказ, и висящая заявка, которую никто не одобрит, была бы обманкой (правило BI).
 */
export type SellerAccessState = "allow" | "request" | "pending" | "rejected" | "revoked" | "deny";

export function sellerAccessDecision(input: {
  product: AccessProduct;
  companyId: string;
  isDealer: boolean;
  request: AccessRequestRow | null;
}): SellerAccessState {
  const actor = sellerAccessActor(input.product);
  // Распоряжающийся сам у себя разрешения не просит.
  if (actor === input.companyId) return "allow";
  // Бесхозный опубликованный паспорт: режимом не управляет никто, значит он открыт.
  if (actor === null) return "allow";

  const req = input.request;
  // Отзыв сильнее одобрения: решение хозяина свежее, и оно отрицательное.
  if (req?.revokedAt) return "revoked";
  if (req?.status === "APPROVED") return "allow";

  if (input.product.sellerAccess === "OPEN") return "allow";
  if (input.product.sellerAccess === "AUTHORIZED") {
    // Дилер подключается сразу — список дилеров и есть правило автоодобрения из ТЗ.
    if (input.isDealer) return "allow";
    return "deny";
  }
  if (req?.status === "PENDING") return "pending";
  if (req?.status === "REJECTED") return "rejected";
  return "request";
}

/**
 * Можно ли записать предложение. Единственная дверь к записи у трёх вызывающих — форма
 * предложения, шаг мастера DK и применение массовой загрузки DU: иначе режим обходится
 * файлом (дословно дефект DV, где отзыв партии обходился новой строкой цены).
 */
export function sellerAccessAllows(state: SellerAccessState): boolean {
  return state === "allow";
}

/** Код отказа для продавца — свои слова у каждого состояния (правило BG о погасшей кнопке). */
export function sellerAccessFailCode(state: SellerAccessState): string {
  switch (state) {
    case "request":
      return "access_request_required";
    case "pending":
      return "access_pending";
    case "rejected":
      return "access_rejected";
    case "revoked":
      return "access_revoked";
    case "deny":
      return "access_not_authorized";
    default:
      return "forbidden";
  }
}

/** Просить разрешение имеет смысл в этих двух состояниях и только в них. */
export function canAskAccess(state: SellerAccessState): boolean {
  return state === "request" || state === "rejected" || state === "revoked";
}

export type RequestConditions = {
  price: number | null;
  currency: string | null;
  unit: string | null;
  cashbackPercent: number | null;
  note: string | null;
};

/**
 * Заявленные условия продавца — то, что он собирается поставить (ТЗ 9.2: «условия
 * продавца: цена, монеты, кэшбэк, регион продаж»). Платформа их **не проверяет** и
 * говорит это на экране: «не ниже рекомендованной цены» — это ценовая политика раздела 18,
 * своего числа RRP у нас нет, и слежение за ним было бы обещанием того, чего мы не делаем.
 *
 * Монеты в условиях не спрашиваем: их называет служба оплаты, а не продавец (решение
 * владельца 6 декабря, слайс DW). Страны и каналы — ТЗ 9.3, следующий слайс.
 */
export function cleanRequestConditions(raw: {
  price?: unknown;
  currency?: unknown;
  unit?: unknown;
  cashbackPercent?: unknown;
  note?: unknown;
}): RequestConditions {
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(String(v).trim().replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const str = (v: unknown, max: number): string | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t ? t.slice(0, max) : null;
  };
  return {
    price: num(raw.price),
    currency: str(raw.currency, 8),
    unit: str(raw.unit, 16),
    cashbackPercent: num(raw.cashbackPercent),
    note: str(raw.note, MAX_REQUEST_NOTE),
  };
}
