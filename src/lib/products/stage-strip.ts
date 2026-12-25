/**
 * Полоса стадий наверху карточки товара (слайс IQ, ТЗ аналитика «Путь продавца»:
 * «сверху карточки — полоса стадий: Паспорт → Цена → Оплата → Склад → Полка → В продаже,
 * с кнопкой следующего действия»).
 *
 * Полоса считается из тех же фактов, что стадия в списке (`StageInput`, слайс IP):
 * одна выборка на оба места, и «на полке» в списке не разойдётся с «на полке» здесь.
 *
 * **Оплата — шаг по желанию.** Продавать можно и наличными у кассы (CK), и ТЗ само
 * называет выбор «Подключить» или «Без оплаты». Поэтому полоса не держит продавца на
 * оплате: следующим действием она становится, только когда обязательные шаги пройдены.
 * Записать «без оплаты» нечем — колонка под одно нажатие была бы вторым автором того, что
 * и так видно (подключена ссылка оплаты или нет), — и шаг просто помечен «по желанию».
 *
 * У услуги, занятия, брони и абонемента склада и полки нет (правило BC): эти шаги
 * выпадают, а не висят вечно невыполненными.
 */
import { countsPieces, kindSpec } from "@/lib/products/kinds";
import type { StageInput } from "@/lib/products/stages";

export const STRIP_STEPS = ["passport", "price", "schedule", "payment", "warehouse", "shelf", "live"] as const;
export type StripStepKey = (typeof STRIP_STEPS)[number];

/** `stopped` — предложение есть, но витрина его не показывает (пауза, отзыв, разрешение). */
export type StripState = "done" | "todo" | "stopped";

export type StripStep = { key: StripStepKey; state: StripState; optional: boolean };

export type StripInput = StageInput & {
  /** У предприятия подключён и живёт приём платежей (CP). */
  payLive: boolean;
};

export type Strip = { steps: StripStep[]; next: StripStepKey | null };

export function stageStrip(i: StripInput): Strip {
  const goods = countsPieces(i.kind);
  // У занятия наличие меряет расписание (слайс IY): «запись открыта» без единого будущего
  // слота — неправда, и шаг «Расписание» стоит после цены.
  const slots = kindSpec(i.kind).meter === "slots";
  const priceDone = Boolean(i.offer?.sellable);
  const facts: Record<StripStepKey, boolean> = {
    passport: i.published,
    price: priceDone,
    payment: i.payLive,
    // «Склад» пройден, если товар хоть раз поступал: полка без прихода не бывает, а
    // проданный до нуля товар склад уже прошёл.
    warehouse: i.everStocked || i.storeQty > 0 || i.shelfQty > 0,
    shelf: i.shelfQty > 0,
    schedule: i.futureSlots > 0,
    live: priceDone && (!goods || i.shelfQty > 0) && (!slots || i.futureSlots > 0),
  };
  const steps: StripStep[] = STRIP_STEPS.filter(
    (k) => (goods || (k !== "warehouse" && k !== "shelf")) && (slots || k !== "schedule"),
  ).map(
    (key) => ({
      key,
      optional: key === "payment",
      state: facts[key] ? "done" : key === "price" && i.offer && !i.offer.sellable ? "stopped" : "todo",
    }),
  );
  // «В продаже» — итог, а не действие: кнопкой следующего шага он не бывает.
  const required = steps.find((s) => !s.optional && s.key !== "live" && s.state !== "done");
  const optional = steps.find((s) => s.optional && s.state !== "done");
  return { steps, next: required?.key ?? optional?.key ?? null };
}
