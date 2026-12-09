/**
 * Блок «Происхождение» паспорта (ТЗ WPP, раздел 5), слайс FE: сырьё и цепочка поставки.
 *
 * Производитель (`manufacturerName`, `ownerCompanyId`) и страна (`originCountry`) были в
 * паспорте с BB и EP; здесь появляются два оставшихся поля строки ТЗ — **откуда взялись
 * материалы** и **какой путь прошла вещь**.
 *
 * Сырьё — это не состав. `ingredients` отвечает «что внутри», как напечатано на
 * упаковке; эти строки отвечают «откуда», и смешать их значило бы завести двух авторов
 * одного факта (правило BI). Доли процентов не заводим: доля — часть состава, и она
 * требует суммы в сто, которой мы не проверяем (правило BD).
 *
 * Партии здесь нет: она принадлежит паре «предприятие × товар» (EY), её заводит приёмка
 * на склад, по ней идёт адресный отзыв (EZ) и проверка по метке на упаковке (FA).
 * Паспорт описывает вещь, а не экземпляр.
 */
import { isCountryCode } from "@/lib/country/profile";
import { isProductKind } from "@/lib/products/kinds";

/**
 * Происхождение бывает у **товара**. У услуги, занятия, брони и абонемента сырья и
 * цепочки поставки не бывает, а «Производитель: студия йоги» читается неверно — поле,
 * которого не бывает, обманка (правило BI, то же решение, что `sizeChartApplies` в FB).
 * Цифровой товар сюда не входит: страна «производства» файла — натяжка, а сырья у него
 * нет вовсе.
 */
export function originApplies(kind: string): boolean {
  return isProductKind(kind) ? kind === "GOODS" : false;
}

/**
 * Этапы цепочки — закрытый реестр в коде: этапу нужны слова на двенадцати языках, а
 * строка из базы выходит на экран пустой (развилка DX «дерево в базе, слова в коде»).
 * Порядок реестра — порядок обычного пути вещи, но **шаги показываются в том порядке, в
 * каком их завёл продавец**: это маршрут, а не классификация.
 */
export const SUPPLY_STAGES = [
  "raw",
  "production",
  "assembly",
  "packaging",
  "qc",
  "storage",
  "transport",
] as const;
export type SupplyStage = (typeof SUPPLY_STAGES)[number];

export const MAX_MATERIALS = 20;
export const MAX_SUPPLY_STEPS = 12;
const MAX_LABEL = 60;
const MAX_NOTE = 200;

/** Сырьё: что за материал и откуда. Страна, поставщик и заметка необязательны. */
export type OriginMaterial = {
  material: string;
  country?: string;
  supplier?: string;
  note?: string;
};

/** Шаг цепочки: что происходило, где и у кого. */
export type SupplyStep = {
  stage: SupplyStage;
  country?: string;
  company?: string;
  note?: string;
};

export type OriginReason =
  | "origin_rows_invalid"
  | "origin_too_many"
  | "origin_row_empty"
  | "origin_country_invalid"
  | "supply_stage_invalid";

export function isSupplyStage(v: unknown): v is SupplyStage {
  return typeof v === "string" && (SUPPLY_STAGES as readonly string[]).includes(v);
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Разбор сырья из формы или JSONB. Пустая строка целиком пропускается — человек нажал
 * «добавить» и не стал заполнять; строка **с чем-нибудь, но без названия материала**
 * отвергается вслух: на экране она читалась бы как «материал неизвестен» (приём
 * `size_row_empty` в FB и `terms_empty` в EI).
 */
export function parseMaterials(
  raw: unknown,
): { ok: true; value: OriginMaterial[] } | { ok: false; reason: OriginReason } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "origin_rows_invalid" };
  if (raw.length > MAX_MATERIALS) return { ok: false, reason: "origin_too_many" };

  const out: OriginMaterial[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return { ok: false, reason: "origin_rows_invalid" };
    const row = r as Record<string, unknown>;
    const material = text(row.material);
    const country = text(row.country).toUpperCase();
    const supplier = text(row.supplier);
    const note = text(row.note);
    if (!material && !country && !supplier && !note) continue;
    if (!material) return { ok: false, reason: "origin_row_empty" };
    if (material.length > MAX_LABEL || supplier.length > MAX_LABEL) {
      return { ok: false, reason: "origin_rows_invalid" };
    }
    if (note.length > MAX_NOTE) return { ok: false, reason: "origin_rows_invalid" };
    if (country && !isCountryCode(country)) return { ok: false, reason: "origin_country_invalid" };

    const item: OriginMaterial = { material };
    if (country) item.country = country;
    if (supplier) item.supplier = supplier;
    if (note) item.note = note;
    out.push(item);
  }
  return { ok: true, value: out };
}

/**
 * Разбор цепочки. **Незнакомый этап — отказ**, а не молчаливый пропуск: у галочек
 * ограничений (EH) выдуманный ключ означает устаревшую форму, а здесь шаг несёт страну и
 * предприятие, и выбросить его молча значит потерять часть маршрута (правило BK «no
 * silent caps»).
 */
export function parseSupplyChain(
  raw: unknown,
): { ok: true; value: SupplyStep[] } | { ok: false; reason: OriginReason } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "origin_rows_invalid" };
  if (raw.length > MAX_SUPPLY_STEPS) return { ok: false, reason: "origin_too_many" };

  const out: SupplyStep[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return { ok: false, reason: "origin_rows_invalid" };
    const row = r as Record<string, unknown>;
    const stageRaw = text(row.stage);
    const country = text(row.country).toUpperCase();
    const company = text(row.company);
    const note = text(row.note);
    if (!stageRaw && !country && !company && !note) continue;
    if (!stageRaw) return { ok: false, reason: "origin_row_empty" };
    if (!isSupplyStage(stageRaw)) return { ok: false, reason: "supply_stage_invalid" };
    if (company.length > MAX_LABEL) return { ok: false, reason: "origin_rows_invalid" };
    if (note.length > MAX_NOTE) return { ok: false, reason: "origin_rows_invalid" };
    if (country && !isCountryCode(country)) return { ok: false, reason: "origin_country_invalid" };

    const item: SupplyStep = { stage: stageRaw };
    if (country) item.country = country;
    if (company) item.company = company;
    if (note) item.note = note;
    out.push(item);
  }
  return { ok: true, value: out };
}

/** Чтение записанного значения для показа: негодное читается как «ничего нет». */
export function asMaterials(raw: unknown): OriginMaterial[] {
  const parsed = parseMaterials(raw);
  return parsed.ok ? parsed.value : [];
}

export function asSupplyChain(raw: unknown): SupplyStep[] {
  const parsed = parseSupplyChain(raw);
  return parsed.ok ? parsed.value : [];
}

/** Ключ подписи этапа: слова живут в переводах, а не в базе. */
export function supplyStageLabelKey(stage: SupplyStage): string {
  return `cabinetProducts.supplyStage.${stage}`;
}

/**
 * Есть ли в блоке что показывать покупателю: раздела без единого факта быть не должно
 * (правило AA «пустым блоком не показываемся»).
 *
 * **Подтверждённый хозяин паспорта здесь не считается и не печатается.** Он уже назван
 * в шапке карточки строкой «Производитель: …» со своим логотипом и ссылкой, и вторая
 * такая строка ниже была бы повтором одного факта в двух местах (правило CV). Поле
 * `manufacturerName` — другое утверждение: кого продавец называет изготовителем, и в
 * шапке его не видно вовсе (там без хозяина стоит «ни один производитель не
 * подтвердил»).
 */
export function hasOriginFacts(input: {
  manufacturer?: string | null;
  country?: string | null;
  materials: readonly OriginMaterial[];
  supplyChain: readonly SupplyStep[];
}): boolean {
  return Boolean(
    input.manufacturer?.trim() ||
      input.country?.trim() ||
      input.materials.length > 0 ||
      input.supplyChain.length > 0,
  );
}
