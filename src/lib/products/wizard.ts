/**
 * Мастер создания позиции в один поток (ТЗ WPP, раздел 9), слайсы DK и FX.
 *
 * Здесь только порядок: какие шаги у этого продавца и этой позиции есть, к какому этапу
 * шаг относится и что мешает уйти дальше. Ни одного поля и ни одного правила проверки тут
 * нет — поля мастер берёт из тех же кусков, что страница паспорта, а проверку делают те
 * же серверные действия (`createProduct`, `saveOffer`, `recordMovement`, `publishProduct`).
 * Вторая копия правил разошлась бы с первой в первую же правку.
 *
 * Слайс FX переложил порядок по живой жалобе владельца. Главное в нём:
 *
 *  - **первый вопрос — чьё это** (`own`): от ответа зависит весь путь, а поиск чужого
 *    паспорта предлагается только тому, кто сказал «продаём чужое»;
 *  - **сначала показать, потом назвать, потом объяснить** (`photos → name → desc`): фото
 *    делают телефоном у полки, это самое лёгкое действие и оно же обложка уровня L1;
 *  - **сначала где, потом почём** (`place → offer`);
 *  - **проверка отделена от подписи** (`check → finish`): одним экраном это читалось как
 *    «подпишите то, что внизу»;
 *  - шаги **«Политика»** (только когда есть из чего выбирать) и **«Участники»** (убран
 *    вовсе — он нужен единицам, а дверь к нему есть в форме паспорта ED и в рабочем
 *    пространстве FF) больше не удлиняют путь каждому.
 */
import { offersFormats } from "@/lib/products/formats";
import { axisFor } from "@/lib/products/kind-order";
import { kindSpec } from "@/lib/products/kinds";

export const WIZARD_STEPS = [
  "own",
  "find",
  "policy",
  "kind",
  "category",
  "photos",
  "name",
  "desc",
  "attrs",
  "voice",
  "formats",
  "place",
  "offer",
  "pay",
  "check",
  "finish",
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** Четыре этапа вместо десяти серых кнопок: прогресс показывает этап, а не обещает нажатие. */
export const WIZARD_PHASES = ["what", "make", "sell", "publish"] as const;
export type WizardPhase = (typeof WIZARD_PHASES)[number];

const PHASE_OF: Record<WizardStep, WizardPhase> = {
  own: "what",
  find: "what",
  policy: "what",
  kind: "what",
  category: "what",
  photos: "make",
  name: "make",
  desc: "make",
  attrs: "make",
  voice: "make",
  formats: "sell",
  place: "sell",
  offer: "sell",
  pay: "sell",
  check: "publish",
  finish: "publish",
};

export function phaseOf(step: WizardStep): WizardPhase {
  return PHASE_OF[step];
}

export type WizardMode = "create" | "sell";
/** Чья продукция: своя или чужая. В базу не пишется — это свойство пути, а не вещи. */
export type WizardOwn = "mine" | "resale";

export type WizardContext = {
  /** `sell` — паспорт уже в облаке: заводим только своё предложение (ТЗ 9.1, путь 1). */
  mode: WizardMode;
  /** Пока не ответили, дальше первого шага не ведём: от ответа зависит весь путь. */
  own: WizardOwn | null;
  kind: string;
  /** Право `pricing: EDIT` — шаг цены. */
  canPrice: boolean;
  /** Право `warehouses: EDIT` — шаг места и первого прихода. */
  canStock: boolean;
  /** Право на раздел «Расписание занятий» (слайс DI) — шаг слотов у занятия. */
  canClasses: boolean;
  /**
   * Виды, разрешённые направлением справочника (слайс DX). Два и больше — у паспорта
   * появляется шаг видов, и тогда цена с расписанием принадлежат **виду**, а не ядру.
   */
  formatsAllowed?: readonly string[];
  /**
   * Сколько своих шаблонов политик у предприятия (слайс ES). Выбор из одного — обманка
   * (правило DY): цепочку тогда считает сервер, а человеку об этом говорит строка.
   */
  policyChoices?: number;
  /**
   * Включён ли у предприятия модуль приёма платежей (GS). Выключенный — это решение
   * владельца (режим «только реклама», GT), а не вопрос, и шага «Оплата» тогда нет.
   */
  payStep?: boolean;
};

/**
 * Есть ли шаг видов. Направление с одним разрешённым видом его не получает: переключатель
 * с одной кнопкой — обманка (правило BI), а паспорт сам и есть этот вид.
 */
export function formatsStepApplies(ctx: WizardContext): boolean {
  return ctx.mode === "create" && offersFormats(ctx.formatsAllowed ?? []);
}

/**
 * Есть ли шаг места и наличия. У типа, наличие которого не меряется вовсе (цифровой
 * товар, услуга, бронь, абонемент), настраивать нечего: экран со словами «тут ничего не
 * нужно» — это шаг-обманка. У товара наличие считает полка, у занятия — расписание, и
 * шага нет, если у человека нет права на соответствующий раздел: он вёл бы в 404.
 */
export function stockStepApplies(ctx: WizardContext): boolean {
  const meter = kindSpec(ctx.kind).meter;
  if (meter === "pieces") return ctx.canStock;
  if (meter === "slots") return ctx.canClasses;
  return false;
}

export function wizardSteps(ctx: WizardContext): WizardStep[] {
  const out: WizardStep[] = ["own"];
  if (!ctx.own) return out;
  // Поиск чужого паспорта предлагаем только тому, кто сказал «продаём чужое»:
  // производителю своей вещи просьба искать штрихкод непонятна.
  if (ctx.own === "resale") out.push("find");
  if (ctx.mode === "create") {
    if ((ctx.policyChoices ?? 0) >= 2) out.push("policy");
    out.push("kind", "category", "photos", "name", "desc", "attrs", "voice");
  }
  if (formatsStepApplies(ctx)) {
    // У паспорта с видами цена и расписание задаются у каждого вида: предложение у
    // самого ядра означало бы две цены на одно занятие (правило BI «у числа один автор»).
    out.push("formats");
  } else {
    if (stockStepApplies(ctx)) out.push("place");
    if (ctx.canPrice) out.push("offer");
    // Оплата (слайс IT, ТЗ «Путь продавца», шаг 4) — после цены: только зная цену, шаг
    // может сказать, встанет ли кнопка «Купить». У видов цена живёт у каждого вида, и
    // сверять её тут не с чем — поэтому в ветке видов шага нет.
    if (ctx.payStep) out.push("pay");
  }
  out.push("check", "finish");
  return out;
}

/** Шаги, которым нужна уже заведённая строка паспорта: до неё им нечего сохранять. */
const NEEDS_PASSPORT: ReadonlySet<WizardStep> = new Set<WizardStep>([
  "desc",
  "attrs",
  "voice",
  "formats",
  "place",
  "offer",
  "pay",
  "check",
  "finish",
]);

export function needsPassport(step: WizardStep): boolean {
  return NEEDS_PASSPORT.has(step);
}

export type WizardState = {
  own: WizardOwn | null;
  kind: string;
  /** Группа каталога — у всего, кроме занятий. */
  category: string;
  /** Направление справочника — у занятий и абонементов. */
  rubricId: string | null;
  photoCount: number;
  name: string;
  /** Заведён ли уже черновик (или выбран чужой паспорт в режиме «продаю это»). */
  passportId: string | null;
};

export type WizardBlocker = "own" | "kind" | "category" | "direction" | "photos" | "name" | "passport";

/**
 * Что мешает уйти с шага дальше. Код, а не `false`: кнопка, погасшая без объяснения, —
 * дефект, который живой прогон ловил уже трижды (BG, BF, и сам этот слайс).
 */
export function stepBlocker(step: WizardStep, state: WizardState): WizardBlocker | null {
  if (step === "own" && !state.own) return "own";
  if (step === "kind" && !state.kind.trim()) return "kind";
  if (step === "category") {
    // Одна ось на экране: у занятия спрашивается направление, у прочего — группа.
    const axis = axisFor(state.kind);
    if (axis === "direction") return state.rubricId ? null : "direction";
    if (axis === "tree") return state.rubricId || state.category.trim() ? null : "category";
    return state.category.trim() ? null : "category";
  }
  if (step === "photos" && state.photoCount < 1) return "photos";
  if (step === "name" && !state.name.trim()) return "name";
  if (needsPassport(step) && !state.passportId) return "passport";
  return null;
}

/** «Шаг 3 из 8»: номер считается по списку шагов этого продавца, а не по всему реестру. */
export function stepPosition(steps: readonly WizardStep[], step: WizardStep): { no: number; total: number } {
  const index = steps.indexOf(step);
  return { no: index < 0 ? 1 : index + 1, total: steps.length };
}

/**
 * Доля пройденного **внутри каждого этапа**: полоса этапа показывает работу этого этапа,
 * а не всего мастера — иначе четыре полоски дублировали бы одно число.
 */
export function phaseProgress(
  steps: readonly WizardStep[],
  step: WizardStep,
): Record<WizardPhase, number> {
  const at = Math.max(0, steps.indexOf(step));
  const out = { what: 0, make: 0, sell: 0, publish: 0 } as Record<WizardPhase, number>;
  for (const ph of WIZARD_PHASES) {
    const inPhase = steps.filter((s) => phaseOf(s) === ph);
    if (inPhase.length === 0) continue;
    const passed = steps.slice(0, at).filter((s) => phaseOf(s) === ph).length;
    out[ph] = Math.round((passed / inPhase.length) * 100);
  }
  return out;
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
