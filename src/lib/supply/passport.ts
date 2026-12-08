/**
 * Паспорт как канал закупки — чистые правила (ТЗ WPP 15.5 п. 4, слайс EW; спека
 * `docs/superpowers/specs/2026-12-09-wpp-passport-supply-channel-design.md`).
 *
 * «Через паспорт» значит **как заявка находит адресата**: производителя называет сам
 * паспорт (`sellerAccessActor` — тот, кто им распоряжается), строка поставщика заводится
 * по его названию сама, цена подставляется из его же оптового прайса (EQ). Второй модели «заказ производителю» рядом с `SupplyOrder` не заводим: она
 * разошлась бы с первой в первый же день (правило BI «у числа один автор»).
 */
import { sellerAccessActor } from "@/lib/products/seller-access";

export type SupplyChannelActor = "PRODUCER" | "BUYER";

/**
 * Кто смотрит вкладку «Закупки» паспорта. ТЗ: видят её **только** предприятие-покупатель
 * и производитель, поэтому третьего исхода нет — `null` означает 404.
 *
 * Основание покупать — то же, что открывает оптовый прайс в EQ (своё предложение,
 * одобренная заявка EF, место в списке дилеров), **или** уже существующий заказ по этой
 * позиции: заказ — основание сам по себе, он уже заведён.
 */
export function supplyChannelActor(
  product: { ownerCompanyId: string | null; createdByCompanyId: string | null; publishedAt: Date | null },
  ctx: {
    companyId: string;
    canSeeSupply: boolean;
    /** Основание покупать: предложение, одобренная заявка EF или список дилеров. */
    hasBuyingGround: boolean;
    /** Уже есть заказ этого предприятия по этой позиции. */
    hasOrders: boolean;
  },
): SupplyChannelActor | null {
  if (!ctx.canSeeSupply) return null;
  // Производитель — тот, кто паспортом **распоряжается** (`sellerAccessActor`, то же
  // правило, что у прайса EQ и доступа EF), а не тот, кто его завёл: опубликованный
  // бесхозный паспорт принадлежит миру (BB).
  if (sellerAccessActor(product) === ctx.companyId) return "PRODUCER";
  if (ctx.hasBuyingGround || ctx.hasOrders) return "BUYER";
  return null;
}

export type ProducerTargetReason =
  | "no_producer"
  /** Производитель — мы сами: заказ самому себе это перемещение между складами (BC). */
  | "self_producer"
  /** Производитель не залистован, снят надзором или удалён: заказ некому читать. */
  | "producer_unavailable";

/**
 * Можно ли адресовать заявку производителю паспорта. Отказ **называется**, а не
 * превращается в пустой экран: кнопка, за которой нет адресата, была бы обманкой
 * (правило BI), а молчаливый пропуск правила автозаказа — тихим обрезанием (правило BK).
 */
export function producerTarget(
  product: { ownerCompanyId: string | null; createdByCompanyId: string | null; publishedAt: Date | null },
  ctx: {
    buyerCompanyId: string;
    /** Состояние предприятия-производителя: залистовано, не снято, не удалено. */
    producerLive: boolean;
  },
): { ok: true; producerCompanyId: string } | { ok: false; reason: ProducerTargetReason } {
  // Производитель — тот, **кто распоряжается** паспортом (`sellerAccessActor`: хозяин,
  // иначе завёдшее предприятие, но только пока паспорт не опубликован), а не тот, кому
  // мы пишем о событиях (`stewardCompanyId`). Разница поймана живым прогоном: у
  // опубликованного **бесхозного** паспорта прогон автозаказа адресовал заявку тому, кто
  // карточку просто завёл, — а опубликованный паспорт принадлежит миру (BB), и его
  // создатель производителем не является. То же правило у прайса EQ, доступа EF и отзыва
  // партии DV.
  const producer = sellerAccessActor(product);
  if (!producer) return { ok: false, reason: "no_producer" };
  if (producer === ctx.buyerCompanyId) return { ok: false, reason: "self_producer" };
  if (!ctx.producerLive) return { ok: false, reason: "producer_unavailable" };
  return { ok: true, producerCompanyId: producer };
}
