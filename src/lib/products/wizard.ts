/**
 * Мастер создания позиции в один поток (ТЗ WPP, раздел 9), слайс DK.
 *
 * Здесь только порядок: какие шаги у этого продавца и этого типа позиции есть, что мешает
 * уйти с шага дальше и требует ли шаг уже заведённого паспорта. Ни одного поля и ни одного
 * правила проверки тут нет — поля мастер берёт из тех же кусков, что страница паспорта, а
 * проверку делают те же серверные действия (`createProduct`, `saveOffer`, `recordMovement`,
 * `publishProduct`). Вторая копия правил разошлась бы с первой в первую же правку.
 *
 * Шаг «Участники» (ТЗ 9, пункт 6) появился в слайсе ED: до него рабочего пространства
 * паспорта (ТЗ 6.1) в проекте не было вовсе, и шаг без единого действия был бы
 * обещанием, а не шагом (правило BI «обманка хуже отказа»). Он необязательный, и это
 * сказано на самом шаге: большинство паспортов продавец заполняет сам.
 */
import { offersFormats } from "@/lib/products/formats";
import { kindSpec } from "@/lib/products/kinds";

export const WIZARD_STEPS = [
  "find",
  // Выбор политик (ТЗ WPP 19.3: «первый шаг мастера создания — выбор шаблона политик»),
  // слайс ES. Первый шаг именно **создания**: `find` — это развилка «заводим новое или
  // продаём чужое», и в режиме «продаю это» политики шага нет вовсе (чужой паспорт мастер
  // не правит, а умолчания предложения приходят из политики самого продавца).
  "policy",
  "kind",
  "category",
  "basics",
  "details",
  "members",
  "formats",
  "offer",
  "stock",
  "finish",
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type WizardMode = "create" | "sell";

export type WizardContext = {
  /** `sell` — паспорт уже в облаке: заводим только своё предложение (ТЗ 9.1, путь 1). */
  mode: WizardMode;
  kind: string;
  /** Право `pricing: EDIT` — шаг цены. */
  canPrice: boolean;
  /** Право `warehouses: EDIT` — шаг прихода на полку. */
  canStock: boolean;
  /** Право на раздел «Расписание занятий» (слайс DI) — шаг слотов у занятия. */
  canClasses: boolean;
  /**
   * Виды, разрешённые направлением справочника (слайс DX). Два и больше — у паспорта
   * появляется шаг видов, и тогда цена с расписанием принадлежат **виду**, а не ядру
   * (ТЗ: «каждая вкладка хранит только свои поля, цену и наличие»).
   */
  formatsAllowed?: readonly string[];
};

/**
 * Есть ли шаг видов. Направление с одним разрешённым видом его не получает: переключатель
 * с одной кнопкой — обманка (правило BI), а паспорт сам и есть этот вид.
 */
export function formatsStepApplies(ctx: WizardContext): boolean {
  return ctx.mode === "create" && offersFormats(ctx.formatsAllowed ?? []);
}

/**
 * Есть ли шаг наличия. У типа, наличие которого не меряется вовсе (цифровой товар,
 * услуга, бронь, абонемент), настраивать нечего: экран со словами «тут ничего не нужно»
 * — это шаг-обманка. У товара наличие считает полка, у занятия — расписание, и шага нет,
 * если у человека нет права на соответствующий раздел: он вёл бы в 404.
 */
export function stockStepApplies(ctx: WizardContext): boolean {
  const meter = kindSpec(ctx.kind).meter;
  if (meter === "pieces") return ctx.canStock;
  if (meter === "slots") return ctx.canClasses;
  return false;
}

export function wizardSteps(ctx: WizardContext): WizardStep[] {
  const out: WizardStep[] = ["find"];
  // Чужой паспорт мастер не правит: его свойства — дело хозяина, а наше дело цена.
  if (ctx.mode === "create") out.push("policy", "kind", "category", "basics", "details", "members");
  if (formatsStepApplies(ctx)) {
    // У паспорта с видами цена и расписание задаются у каждого вида: предложение у
    // самого ядра означало бы две цены на одно занятие (правило BI «у числа один
    // автор»). Поэтому вместо шагов цены и наличия — шаг видов со ссылками в них.
    out.push("formats");
  } else {
    if (ctx.canPrice) out.push("offer");
    if (stockStepApplies(ctx)) out.push("stock");
  }
  out.push("finish");
  return out;
}

/** Шаги, которым нужна уже заведённая строка паспорта: до неё им нечего сохранять. */
const NEEDS_PASSPORT: ReadonlySet<WizardStep> = new Set<WizardStep>([
  "details",
  "members",
  "formats",
  "offer",
  "stock",
  "finish",
]);

export function needsPassport(step: WizardStep): boolean {
  return NEEDS_PASSPORT.has(step);
}

export type WizardState = {
  /** Название: без него строка паспорта не завелась бы вовсе (`name_required`). */
  name: string;
  /** Заведён ли уже черновик (или выбран чужой паспорт в режиме «продаю это»). */
  passportId: string | null;
};

/**
 * Что мешает уйти с шага дальше. Код, а не `false`: кнопка, погасшая без объяснения, —
 * дефект, который живой прогон ловил уже дважды (BG, BF).
 */
export function stepBlocker(step: WizardStep, state: WizardState): "name" | "passport" | null {
  if (step === "basics" && !state.name.trim()) return "name";
  if (needsPassport(step) && !state.passportId) return "passport";
  return null;
}

/** «Шаг 3 из 8»: номер считается по списку шагов этого продавца, а не по всему реестру. */
export function stepPosition(steps: readonly WizardStep[], step: WizardStep): { no: number; total: number } {
  const index = steps.indexOf(step);
  return { no: index < 0 ? 1 : index + 1, total: steps.length };
}

export function nextStep(steps: readonly WizardStep[], step: WizardStep): WizardStep | null {
  const index = steps.indexOf(step);
  if (index < 0 || index >= steps.length - 1) return null;
  return steps[index + 1];
}

export function prevStep(steps: readonly WizardStep[], step: WizardStep): WizardStep | null {
  const index = steps.indexOf(step);
  if (index <= 0) return null;
  return steps[index - 1];
}
