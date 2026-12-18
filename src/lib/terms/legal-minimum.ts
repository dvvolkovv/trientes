import type { TermsItem } from "./items";

/**
 * Законный минимум страны: срок возврата и гарантия.
 *
 * ТЗ требует этого дословно — «если продавец ставит срок меньше обязательного,
 * система предупреждает и не сохраняет; лучше закона — можно». Поля у профиля
 * страны заведены слайсом EP (`minReturnDays`, `minWarrantyMonths`) и до этого
 * слайса **не держали ничего**: EP прямо записал «профиль подсказывает, а не
 * исполняет».
 *
 * Три правила, без которых охранник был бы вреден:
 *
 * 1. **Нет профиля или он выключен — минимума нет** (fail-open, дословно EP):
 *    выдать наше умолчание за закон страны нельзя.
 * 2. **Проверяется только меняющееся значение** (приём `cashbackWithinLimits` в
 *    ES): у живых предприятий сроки стоят с BN и EJ, и ужесточение не должно
 *    запирать им правку соседнего поля. Прежнее значение остаётся как было,
 *    пока его не трогают.
 * 3. **Пустое значение минимумом не меряется:** «не названо» и «меньше закона» —
 *    разные вещи (правило BD), а закон покупателю в этом случае и так
 *    принадлежит: правил продавца просто нет.
 */
export type LegalMinimum = {
  /** Страна, чей минимум применяется. */
  country: string;
  minReturnDays: number | null;
  minWarrantyMonths: number | null;
};

export type MinimumCheck = { ok: true } | { ok: false; reason: "return_below_minimum" | "warranty_below_minimum"; country: string; minimum: number };

/**
 * Годятся ли названные сроки. `prev` — то, что стояло до правки: значение, которое
 * человек не трогал, охранник не проверяет.
 */
export function checkAgainstMinimum(
  next: { returnDays?: number | null; warrantyMonths?: number | null },
  prev: { returnDays?: number | null; warrantyMonths?: number | null },
  minimum: LegalMinimum | null,
): MinimumCheck {
  if (!minimum) return { ok: true };

  const returnChanged = next.returnDays !== undefined && next.returnDays !== (prev.returnDays ?? null);
  if (
    returnChanged &&
    typeof next.returnDays === "number" &&
    typeof minimum.minReturnDays === "number" &&
    next.returnDays < minimum.minReturnDays
  ) {
    return { ok: false, reason: "return_below_minimum", country: minimum.country, minimum: minimum.minReturnDays };
  }

  const warrantyChanged =
    next.warrantyMonths !== undefined && next.warrantyMonths !== (prev.warrantyMonths ?? null);
  if (
    warrantyChanged &&
    typeof next.warrantyMonths === "number" &&
    typeof minimum.minWarrantyMonths === "number" &&
    next.warrantyMonths < minimum.minWarrantyMonths
  ) {
    return {
      ok: false,
      reason: "warranty_below_minimum",
      country: minimum.country,
      minimum: minimum.minWarrantyMonths,
    };
  }

  return { ok: true };
}

/**
 * Шаблон правил по стране и роду занятий предприятия.
 *
 * Шаблон **заполняет поля, а не становится вторым их автором** (дословно приём
 * политик ES): нажал «взять шаблон» — поля заполнились, дальше правит человек,
 * и шаблон их больше не читает. Поэтому здесь нет никакой прозы: срок берётся
 * из законного минимума страны (нет профиля — срока нет, выдумывать закон
 * нельзя), а пункты предлагаются **ключами**; текст к ним пишет продавец, и
 * подписи ключей лежат в переводах.
 */
export function suggestTermsItems(activities: string[]): TermsItem[] {
  const keys: TermsItem["key"][] = ["exceptions"];
  if (activities.includes("classes")) keys.push("classCancel");
  if (activities.includes("goods")) keys.push("delivery");
  keys.push("cryptoRefund");
  return keys.map((key) => ({ key, title: null, text: "" }));
}
