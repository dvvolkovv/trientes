/**
 * События паспорта веером (слайс EO, ТЗ WPP 16.3).
 *
 * Событие предприятия (CO) принадлежит одному предприятию, а событие паспорта — факт о
 * **вещи**, и заинтересованных много: стюард, продавцы, участники (ED). Поэтому одно
 * изменение рождает по строке `CompanyEvent` каждому причастному: вся машинерия CO
 * (правила, лента, `GET /api/merchant/v1/events`, доставка с подписью и повторами)
 * работает без изменений, и продавец вправе повесить на чужую правку своё правило.
 *
 * Своя таблица событий паспорта со своей доставкой была бы **второй реализацией
 * доставки** (запрет BI; прецеденты `applyDeltas` BI, `applyFields` EE, `offer-write` EN).
 *
 * Зовётся **после коммита** и ничего не ждёт: сбой автоматизации работу не роняет
 * (прецеденты `ensureCase` AN, `logCompanyAction` BE) — паспорт дороже события о нём.
 */
import { prisma } from "@/lib/prisma";
import type { AutomationEvent, EventData } from "@/lib/automation/events";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { readPassportAudience, type AudienceEntry, type PassportRole } from "@/lib/products/audience";

export type PassportEventKind = Extract<
  AutomationEvent,
  "PASSPORT_UPDATED" | "PASSPORT_VERSION_LOCKED" | "PASSPORT_RECALLED" | "PASSPORT_RECALL_LIFTED"
>;

type EmitInput = {
  productId: string;
  kind: PassportEventKind;
  subject?: string | null;
  data: EventData;
  /** Чьё действие: своё предприятие или `null` — платформа (бесхозный паспорт, DV). */
  actorCompanyId?: string | null;
  actorUserId?: string | null;
};

/**
 * Веер по всем причастным. **Инициатор получает событие тоже** — отход от правила BF/BQ
 * «автору своего действия не пишем»: то правило про весть человеку, а получатель здесь
 * организация, и её учётная система не обязана быть автором правки.
 */
export async function emitPassportEvent(input: EmitInput): Promise<void> {
  try {
    const { entries, dropped } = await readPassportAudience(input.productId);
    if (entries.length === 0) return;
    if (dropped > 0) {
      console.warn("passport_event_audience_trimmed", input.productId, input.kind, "dropped", dropped);
    }
    const actorName = await actorCompanyName(input.actorCompanyId ?? null);
    await fanOut(entries, input, actorName);
  } catch (error) {
    console.error("passport_event_failed", input.productId, input.kind, error);
  }
}

/**
 * Цена предложения уходит **только продавцу и стюарду**, а не веером. Публичность цены
 * означает «можно прийти и посмотреть», а не «мы вам пришлём»: рассылать её конкурентам
 * платформа не обещала. Стюард получает по праву ведущего ценовую политику (ТЗ 18) и уже
 * видит цены в аналитике производителя (EL).
 */
export async function emitOfferPriceEvent(input: {
  productId: string;
  sellerCompanyId: string;
  subject?: string | null;
  data: EventData;
  actorUserId?: string | null;
}): Promise<void> {
  try {
    const product = await prisma.product.findUnique({
      where: { id: input.productId },
      select: { ownerCompanyId: true, createdByCompanyId: true },
    });
    if (!product) return;
    const steward = product.ownerCompanyId ?? product.createdByCompanyId;
    const entries: AudienceEntry[] = [{ companyId: input.sellerCompanyId, role: "seller" }];
    if (steward && steward !== input.sellerCompanyId) entries.push({ companyId: steward, role: "steward" });
    const actorName = await actorCompanyName(input.sellerCompanyId);
    await fanOut(
      entries,
      { ...input, kind: "OFFER_PRICE_CHANGED" as AutomationEvent, actorUserId: input.actorUserId },
      actorName,
    );
  } catch (error) {
    console.error("offer_price_event_failed", input.productId, error);
  }
}

/**
 * Смена оптового прайса (слайс EQ, ТЗ WPP 18 п.5). Получатели названы вызывающим — это
 * те, **кого строка касается** (`wholesaleAudience`): индивидуальный договор уходит
 * одному продавцу, общая строка — тем, у кого есть основание покупать. Стюард получает
 * событие тоже: он ведёт прайс, и его учётная система не обязана быть автором правки
 * (дословно отход EO от правила «автору своего действия не пишем»).
 */
export async function emitWholesalePriceEvent(input: {
  productId: string;
  ownerCompanyId: string;
  buyerCompanyIds: readonly string[];
  subject?: string | null;
  data: EventData;
  actorUserId?: string | null;
}): Promise<void> {
  try {
    const entries: AudienceEntry[] = [{ companyId: input.ownerCompanyId, role: "steward" }];
    for (const companyId of new Set(input.buyerCompanyIds)) {
      if (companyId !== input.ownerCompanyId) entries.push({ companyId, role: "seller" });
    }
    const actorName = await actorCompanyName(input.ownerCompanyId);
    await fanOut(
      entries,
      { ...input, kind: "WHOLESALE_PRICE_CHANGED" as AutomationEvent, actorUserId: input.actorUserId },
      actorName,
    );
  } catch (error) {
    console.error("wholesale_price_event_failed", input.productId, error);
  }
}

async function actorCompanyName(companyId: string | null): Promise<string | null> {
  if (!companyId) return null;
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { displayName: true } });
  return row?.displayName ?? null;
}

/**
 * Одна строка на получателя. Роль получателя кладётся в снимок: внешняя система должна
 * различать «изменили мой паспорт» и «изменился паспорт, который я продаю».
 */
async function fanOut(
  entries: readonly { companyId: string; role: PassportRole }[],
  input: { kind: AutomationEvent; subject?: string | null; data: EventData; actorUserId?: string | null },
  actorCompanyName: string | null,
): Promise<void> {
  for (const entry of entries) {
    await emitCompanyEvent({
      companyId: entry.companyId,
      kind: input.kind,
      subject: input.subject ?? null,
      actorUserId: input.actorUserId ?? null,
      data: { ...input.data, actorCompanyName, audienceRole: entry.role },
    });
  }
}
