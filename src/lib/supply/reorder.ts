/**
 * Автозаказ — чистое правило отбора. Спеки
 * `docs/superpowers/specs/2026-11-19-supplier-portal-autoorder-design.md` (слайс BI) и
 * `docs/superpowers/specs/2026-12-08-wpp-purchase-request-design.md` (слайс EV, ТЗ WPP 15.5).
 *
 * Прогон формирует **черновик**, а не отправляет заказ: отправка это обещание купить, и
 * его автором должен быть человек. Отбор чистый ровно затем, чтобы его можно было
 * проверить тестом: живой прогон ходит раз в сутки, и ошибка в нём видна только через
 * сутки.
 */

/** Сутки в миллисекундах — срок поставки и срок акции меряются днями. */
const DAY_MS = 86_400_000;

/** Тренд считается значимым от четверти: шум месяца меньше. */
export const TREND_MIN_SHIFT = 0.25;
/**
 * Вилка отношения продаж. Без неё месяц с нулём даёт бесконечность, а месяц с одной
 * продажей — двадцатикратную поправку: предложение обязано остаться правдоподобным.
 */
export const TREND_CAP_LOW = 0.5;
export const TREND_CAP_HIGH = 2;
/** Дней акции в поправку берём не больше: длинная акция — это уже не акция. */
export const PROMO_MAX_DAYS = 60;

/** Из чего сложилось количество. Показывается словами, а не кодом. */
export type DraftReasonCode =
  | "below_point"
  | "lead_time"
  | "in_transit"
  | "on_order"
  | "pack"
  /** Поправку применил человек — иначе количество не следует из остальных причин. */
  | "suggest_applied";
export type DraftReason = { code: DraftReasonCode; qty?: number; days?: number };

/** Поправка с причиной (ТЗ 15.5). Одна на строку: два числа рядом — неоднозначность. */
export type SuggestionCode = "promo" | "trend_up" | "trend_down";
export type SuggestReason = {
  code: SuggestionCode;
  qty?: number;
  days?: number;
  pct?: number;
  date?: string;
};

export type ReorderCandidate = {
  ruleId: string;
  companyId: string;
  warehouseId: string;
  productId: string;
  supplierId: string;
  minQty: number;
  targetQty: number;
  /** Что лежит на складе правила. */
  onHand: number;
  /** Что едет на этот склад: товар в пути уже куплен. */
  inTransit: number;
  /** Что уже заказано у поставщика незакрытым заказом по этой паре. */
  onOrder: number;
  /** По этой паре «склад × товар» есть незакрытый заказ. */
  hasOpenOrder: boolean;
  /** Срок поставки в днях: отвечает на «когда заказывать», а не «сколько» (слайс EV). */
  leadTimeDays?: number | null;
  /** Кратность упаковки: количество округляется **вверх**. */
  packSize?: number | null;
  /** Темп продаж этой позиции с этого склада, единиц в сутки. */
  velocityPerDay?: number | null;
  /** Продано за окно и за предыдущее такое же — для тренда. */
  soldRecent?: number | null;
  soldPrev?: number | null;
  /** Идущая или начинающаяся акция продавца по этой позиции (слайс EU). */
  promo?: { startsAt: Date; endsAt: Date; discountPercent: number | null } | null;
  /** Ответственный товаровед, уже выбранный лестницей `resolveResponsible`. */
  assigneeId?: string | null;
};

export type ReorderLine = {
  ruleId: string;
  productId: string;
  qty: number;
  /** Почему столько. Без этого конструктор автозаказа неотлаживаем. */
  reasons: DraftReason[];
  /** Поправка — предложение, а не расчёт: применяет её человек нажатием. */
  suggestedQty: number | null;
  suggestReasons: SuggestReason[];
};

/**
 * Черновик на одного поставщика: поставщику приходит заказ, а не пачка по позиции.
 *
 * В ключ входит и ответственный: черновик, адресованный двум людям, не адресован никому
 * (ТЗ 15.5 — «одна заявка — один получатель»).
 */
export type ReorderDraft = {
  companyId: string;
  supplierId: string;
  warehouseId: string;
  assigneeId: string | null;
  lines: ReorderLine[];
};

function round3(value: number): number {
  return Number(value.toFixed(3));
}

/**
 * Вверх до кратности упаковки. Сравнение с запасом: `2 / 0.5` в двоичной дроби бывает
 * `4.000000000000001`, и честный `Math.ceil` заказал бы пятую упаковку.
 */
export function roundUpToPack(qty: number, pack: number | null | undefined): number {
  if (!pack || pack <= 0) return round3(qty);
  const packs = Math.ceil(round3(qty / pack) - 1e-9);
  return round3(packs * pack);
}

/**
 * Что заказывать. Охранники BI, и каждый из них родился из вопроса «что будет завтра»:
 *
 * 1. **Запас в пути считается наравне с остатком** — иначе прогон каждое утро заказывает
 *    то, что уже едет.
 * 2. **Незакрытый заказ по этой паре молчит целиком** — без этого через неделю молчания
 *    кладовщика в очереди лежало бы семь одинаковых черновиков.
 * 3. **Количество округляется вверх до трёх знаков** — заказ на 0,0004 ящика это не заказ.
 *
 * Слайс EV добавил три:
 *
 * 4. **Срок поставки срабатывает раньше порога** — позиция попадает в черновик и тогда,
 *    когда остатка пока хватает, но при нынешнем темпе его не хватит до привоза. В само
 *    количество срок поставки **не входит**: сколько — это «пополнить до», и его назвал
 *    человек (у числа один автор).
 * 5. **Кратность упаковки округляет вверх** — ящик по двенадцать не продаётся штуками.
 * 6. **Поправка стоит рядом, а не внутри количества** — акция сильнее тренда: это факт о
 *    будущем, а тренд — продолжение прошлого.
 */
export function reorderPlan(candidates: readonly ReorderCandidate[], now: Date = new Date()): ReorderDraft[] {
  const drafts = new Map<string, ReorderDraft>();
  for (const c of candidates) {
    if (c.hasOpenOrder) continue;
    const available = c.onHand + c.inTransit + c.onOrder;
    const reasons: DraftReason[] = [];
    const velocity = c.velocityPerDay && c.velocityPerDay > 0 ? c.velocityPerDay : 0;

    let triggered = false;
    if (available <= c.minQty) {
      triggered = true;
      reasons.push({ code: "below_point", qty: round3(available) });
    } else if (velocity > 0 && c.leadTimeDays && c.leadTimeDays > 0) {
      const consumed = round3(velocity * c.leadTimeDays);
      if (available - consumed <= c.minQty) {
        triggered = true;
        reasons.push({ code: "lead_time", days: c.leadTimeDays, qty: consumed });
      }
    }
    if (!triggered) continue;

    const exact = round3(c.targetQty - available);
    if (exact <= 0) continue;
    if (c.inTransit > 0) reasons.push({ code: "in_transit", qty: round3(c.inTransit) });
    if (c.onOrder > 0) reasons.push({ code: "on_order", qty: round3(c.onOrder) });

    const qty = roundUpToPack(exact, c.packSize);
    if (c.packSize && c.packSize > 0 && qty !== exact) reasons.push({ code: "pack", qty: c.packSize });

    let suggestedQty: number | null = null;
    let suggestReasons: SuggestReason[] = [];

    // Акция: «при нынешнем темпе за N дней акции уйдёт ещё M». Множителя «акция поднимает
    // продажи вдвое» мы не выдумываем — своего коэффициента у нас нет (правило BD).
    if (c.promo && velocity > 0) {
      const from = Math.max(now.getTime(), c.promo.startsAt.getTime());
      const days = Math.min(PROMO_MAX_DAYS, Math.ceil((c.promo.endsAt.getTime() - from) / DAY_MS));
      if (days > 0) {
        const extra = round3(velocity * days);
        const candidate = roundUpToPack(exact + extra, c.packSize);
        if (extra > 0 && candidate > qty) {
          suggestedQty = candidate;
          suggestReasons = [
            {
              code: "promo",
              days,
              qty: extra,
              ...(c.promo.discountPercent !== null ? { pct: c.promo.discountPercent } : {}),
              date: c.promo.endsAt.toISOString().slice(0, 10),
            },
          ];
        }
      }
    }

    if (suggestedQty === null && c.soldRecent != null && c.soldPrev != null && c.soldPrev > 0) {
      const ratio = c.soldRecent / c.soldPrev;
      if (ratio >= 1 + TREND_MIN_SHIFT || ratio <= 1 - TREND_MIN_SHIFT) {
        const capped = Math.min(TREND_CAP_HIGH, Math.max(TREND_CAP_LOW, ratio));
        const candidate = roundUpToPack(exact * capped, c.packSize);
        if (candidate > 0 && candidate !== qty) {
          suggestedQty = candidate;
          suggestReasons = [
            { code: ratio > 1 ? "trend_up" : "trend_down", pct: Math.round(Math.abs(ratio - 1) * 100) },
          ];
        }
      }
    }

    // Склад назначения — склад правила: добирать надо туда, где кончилось. Поэтому
    // ключ черновика — поставщик, склад и ответственный вместе.
    const assigneeId = c.assigneeId ?? null;
    const key = `${c.companyId}:${c.supplierId}:${c.warehouseId}:${assigneeId ?? ""}`;
    const draft = drafts.get(key) ?? {
      companyId: c.companyId,
      supplierId: c.supplierId,
      warehouseId: c.warehouseId,
      assigneeId,
      lines: [],
    };
    draft.lines.push({ ruleId: c.ruleId, productId: c.productId, qty, reasons, suggestedQty, suggestReasons });
    drafts.set(key, draft);
  }
  return [...drafts.values()];
}

/**
 * Порог достигнут: остатка на складе правила не больше порога (слайс CM).
 *
 * Одно сравнение на два места — число «ниже порога» в сводке и пометка строки в
 * разделе «Поставки». Своей копии не заводим: число сводки обязано быть разбираемо
 * глазом там, куда ведёт плитка, а вторая копия правила однажды разошлась бы
 * (болезнь списка локалей из уборки AU).
 *
 * Запас в пути тут **не учитывается**, в отличие от `reorderPlan`, и это разные
 * вопросы: прогон спрашивает «надо ли заказывать ещё», а человек на экране — «лежит
 * ли на складе меньше, чем я велел держать». Едущий товар на полке не лежит.
 */
export function belowThreshold(row: { onHand: number; minQty: number }): boolean {
  return row.onHand <= row.minQty;
}

// ──────────────────── Ответственный товаровед (ТЗ 15.5, слайс EV) ────────────────────

export const SUPPLY_SCOPES = ["PRODUCT", "CATEGORY", "WAREHOUSE"] as const;
export type SupplyScopeKind = (typeof SUPPLY_SCOPES)[number];

export type ResponsibleEntry = { scope: SupplyScopeKind; scopeKey: string; userId: string };

export function isSupplyScope(value: string): value is SupplyScopeKind {
  return (SUPPLY_SCOPES as readonly string[]).includes(value);
}

/**
 * Кому адресован черновик. Побеждает ближайшая к позиции ось: позиция → категория →
 * склад — та же лестница, что ставка кэшбэка BD, оптовый прайс EQ и страновые условия
 * EI. Никого не нашлось — черновик остаётся общим: адресат, выдуманный платформой, хуже
 * отсутствия адресата.
 */
export function resolveResponsible(
  entries: readonly ResponsibleEntry[],
  target: { productId: string; categoryKey: string | null; warehouseId: string },
): string | null {
  const find = (scope: SupplyScopeKind, key: string | null): string | null => {
    if (!key) return null;
    return entries.find((e) => e.scope === scope && e.scopeKey === key)?.userId ?? null;
  };
  return (
    find("PRODUCT", target.productId) ??
    find("CATEGORY", target.categoryKey) ??
    find("WAREHOUSE", target.warehouseId)
  );
}

// ──────────────────── Лимит утверждения (ТЗ 15.5 п. 3, слайс EV) ────────────────────

export type ApprovalReason = "over_limit" | "unknown_total" | "currency_mismatch";
export type ApprovalVerdict = { required: boolean; reason: ApprovalReason | null };

/**
 * Нужно ли утверждение владельца перед отправкой.
 *
 * **Владельца лимит не держит**: он ставит его сам и снимет в одно нажатие, а ворота,
 * которые привратник открывает себе, воротами не являются (разбор ES о политиках).
 *
 * **Чего нельзя сравнить — то утверждается** (fail-closed, правило BE): цена в заказе
 * справочная и необязательная, и пропусти мы заказ без суммы — лимит обходился бы пустым
 * полем цены; валюты разных заказов мы не складываем и курс не выдумываем (CK, CL, EI).
 */
export function approvalCheck(input: {
  total: number | null;
  currency: string;
  limit: number | null;
  limitCurrency: string | null;
  byOwner: boolean;
}): ApprovalVerdict {
  if (input.byOwner) return { required: false, reason: null };
  if (input.limit === null || !Number.isFinite(input.limit)) return { required: false, reason: null };
  if (input.total === null) return { required: true, reason: "unknown_total" };
  if (!input.limitCurrency || input.limitCurrency !== input.currency) {
    return { required: true, reason: "currency_mismatch" };
  }
  if (input.total > input.limit) return { required: true, reason: "over_limit" };
  return { required: false, reason: null };
}
