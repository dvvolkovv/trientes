/**
 * Что предлагать первым, когда человек заводит позицию (слайс FX).
 *
 * Мастер спрашивал «тип позиции» шестью равными плитками — нашей внутренней осью (чем
 * меряется наличие, правило DG). Продуктовая лавка видела «Бронирование ресурса», студия
 * йоги — «Физические товары», и выбирать приходилось из того, чего у них не бывает.
 *
 * Предприятие уже сказало о себе при заведении: вид заведения (BN) и отрасль (BU).
 * Отсюда порядок: сперва то, что бывает у этого рода занятий, остальное — за строкой
 * «другое». Это **подсказка, а не калитка**: ни один тип не исчезает, незнакомый род
 * занятий получает общий порядок, а не пустой экран (fail-open — в отличие от прав, где
 * умолчание «запрещено», правило BE).
 *
 * Реестр в коде, как виды заведения (BN) и типы позиции (DG): новый род занятий приходит
 * с решением «что ему предлагать», а не пустой строкой на экране.
 */
import { PRODUCT_KINDS, type ProductKind } from "@/lib/products/kinds";
import { rubricBranchOfKind } from "@/lib/rubrics/tree";

/** Порядок, когда о роде занятий не известно ничего. */
const GENERAL: readonly ProductKind[] = ["GOODS", "SERVICE", "CLASS", "PASS", "DIGITAL", "BOOKING"];

/** Вид заведения — ближе к делу, чем отрасль: он про само место торговли. */
const BY_CATEGORY: Record<string, readonly ProductKind[]> = {
  grocery: ["GOODS", "SERVICE"],
  clothing: ["GOODS", "SERVICE"],
  electronics: ["GOODS", "SERVICE"],
  pharmacy: ["GOODS", "SERVICE"],
  fuel: ["GOODS", "SERVICE"],
  charging: ["SERVICE", "GOODS"],
  cafe: ["GOODS", "BOOKING"],
  restaurant: ["GOODS", "BOOKING"],
  bar: ["GOODS", "BOOKING"],
  hotel: ["BOOKING", "SERVICE"],
  beauty: ["SERVICE", "PASS"],
  wellness: ["CLASS", "PASS"],
  services: ["SERVICE", "GOODS"],
  exchange: ["SERVICE", "GOODS"],
  atm: ["SERVICE", "GOODS"],
};

/** Отрасль — запасной ответ: у предприятия без точек вида заведения может не быть. */
const BY_INDUSTRY: Record<string, readonly ProductKind[]> = {
  education: ["CLASS", "PASS"],
  health: ["SERVICE", "CLASS"],
  it: ["DIGITAL", "SERVICE"],
  media: ["DIGITAL", "SERVICE"],
  hospitality: ["BOOKING", "SERVICE"],
  retail: ["GOODS", "SERVICE"],
  wholesale: ["GOODS", "SERVICE"],
  manufacturing: ["GOODS", "SERVICE"],
  foodProduction: ["GOODS", "SERVICE"],
  agriculture: ["GOODS", "SERVICE"],
  chemicals: ["GOODS", "SERVICE"],
  mining: ["GOODS", "SERVICE"],
  oilGas: ["GOODS", "SERVICE"],
  energy: ["SERVICE", "GOODS"],
  food: ["GOODS", "BOOKING"],
  construction: ["SERVICE", "GOODS"],
  realEstate: ["BOOKING", "SERVICE"],
  legal: ["SERVICE", "DIGITAL"],
  finance: ["SERVICE", "DIGITAL"],
  crypto: ["SERVICE", "DIGITAL"],
  transport: ["SERVICE", "GOODS"],
  automotive: ["GOODS", "SERVICE"],
  telecom: ["SERVICE", "DIGITAL"],
};

export type KindOrder = { first: ProductKind[]; rest: ProductKind[] };

/**
 * Что показать первым, а что спрятать за «другое». Ни один тип не теряется: вместе
 * `first` и `rest` всегда дают полный реестр — иначе род занятий, о котором мы не
 * подумали, отнимал бы у продавца возможность завести то, что он продаёт.
 */
export function kindsForBusiness(category: string | null, industry: string | null): KindOrder {
  const pick = (category && BY_CATEGORY[category]) || (industry && BY_INDUSTRY[industry]) || null;
  const first = [...(pick ?? GENERAL.slice(0, 2))];
  const rest = PRODUCT_KINDS.filter((k) => !first.includes(k)).sort(
    (a, b) => GENERAL.indexOf(a) - GENERAL.indexOf(b),
  );
  return { first, rest };
}

/**
 * Какой осью спрашивать «что это»: направлением справочника или группой каталога.
 *
 * Две оси разом не показываются никогда — это и была жалоба владельца 12 декабря: у
 * направлений справочника (DX) товарных веток нет вовсе, и продуктовой лавке йога с
 * боксом не нужны ни одной строкой. У занятия, наоборот, группу не спрашиваем: её
 * подставляет само направление (`Rubric.categoryKey`), и спросить второй раз значило бы
 * иметь двух авторов одного факта (правило BI).
 */
export function axisFor(kind: string): "direction" | "tree" | "category" {
  // Ветку рубрики решает один реестр (`rubricBranchOfKind`). Товар и цифровой товар
  // (слайс JR) — дерево товарной ветки: раздел › направление › вид; не нашлось нужного —
  // та же группа каталога, что была до дерева, поэтому позиция встаёт в каталог всегда.
  const branch = rubricBranchOfKind(kind);
  if (branch === "SERVICES") return "direction";
  if (branch === "GOODS") return "tree";
  return "category";
}
