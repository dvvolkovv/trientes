/**
 * Запись оптового прайса и ходов торга (ТЗ WPP 18, слайс EQ) — **единственная дверь**
 * (правило BI «у числа один автор»).
 *
 * Право здесь не проверяется: у человека его спрашивает `canWrite(gate, "pricing")` со
 * стороны производителя и `canWrite(gate, "supply")` со стороны покупателя — это два
 * разных вопроса к двум разным сущностям (дословно разбор `offer-write` в EN). Ядро
 * получает уже решённого автора и решённую роль.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { notifyWholesale, sectionManagers } from "@/lib/products/wholesale-notify";
import { emitWholesalePriceEvent } from "@/lib/automation/passport-emit";
import { readRequest, wholesaleVisibleTo } from "@/lib/products/wholesale-read";
import {
  canAccept,
  canMove,
  MAX_REQUEST_COUNTRIES,
  MAX_REQUEST_NOTE,
  MAX_REQUEST_ROUNDS,
  parseRrp,
  parseWholesaleInput,
  type WholesaleInput,
} from "@/lib/products/wholesale";
import { COUNTRIES } from "@/lib/countries";
import { parseAmount, OFFER_CURRENCIES } from "@/lib/products/offers-rules";

export type WriteFail = { ok: false; reason: string };
const fail = (reason: string): WriteFail => ({ ok: false, reason });

/** Паспорт и его стюард: прайс ведёт тот, кто распоряжается карточкой (`sellerAccessActor`, EF). */
async function stewardOf(productId: string) {
  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      name: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      sellerAccess: true,
      suspendedAt: true,
    },
  });
  if (!product) return null;
  return { product, steward: sellerAccessActor(product) };
}

/** Строка прайса: заведение и правка одной дверью — две разошлись бы полями. */
export async function writeWholesaleRow(input: {
  companyId: string;
  productId: string;
  rowId: string | null;
  row: WholesaleInput;
  userId: string | null;
}): Promise<{ ok: true; id: string } | WriteFail> {
  const found = await stewardOf(input.productId);
  if (!found) return fail("not_found");
  if (found.steward !== input.companyId) return fail("not_steward");

  const rowCount = input.rowId
    ? 0
    : await prisma.wholesalePrice.count({ where: { productId: input.productId } });
  const parsed = parseWholesaleInput(input.row, { rowCount });
  if (!parsed.ok) return fail(parsed.reason);
  const value = parsed.value;

  if (value.scope === "COMPANY" && value.buyerCompanyId) {
    // Индивидуальный договор заводится **залистованному** предприятию, и своему же
    // предприятию — незачем: оно и есть производитель.
    if (value.buyerCompanyId === input.companyId) return fail("buyer_is_self");
    const buyer = await prisma.company.findFirst({
      where: { id: value.buyerCompanyId, status: "APPROVED", deletedAt: null },
      select: { id: true },
    });
    if (!buyer) return fail("buyer_unknown");
  }

  let id = input.rowId ?? "";
  if (input.rowId) {
    const existing = await prisma.wholesalePrice.findFirst({
      where: { id: input.rowId, productId: input.productId },
      select: { id: true, requestId: true },
    });
    if (!existing) return fail("row_unknown");
    // Строку, рождённую согласованием, руками не правят: правка переписала бы то, под чем
    // обе стороны подписались. Снять её можно — это отказ от договора, а не подмена.
    if (existing.requestId) return fail("row_negotiated");
    await prisma.wholesalePrice.update({
      where: { id: existing.id },
      data: {
        scope: value.scope,
        buyerCompanyId: value.buyerCompanyId,
        country: value.country,
        minQty: new Prisma.Decimal(value.minQty),
        price: value.price === null ? null : new Prisma.Decimal(value.price),
        currency: value.currency,
        discountPercent: value.discountPercent === null ? null : new Prisma.Decimal(value.discountPercent),
        unit: value.unit,
        validFrom: value.validFrom,
        validTo: value.validTo,
        note: value.note,
      },
    });
  } else {
    const created = await prisma.wholesalePrice.create({
      data: {
        productId: input.productId,
        ownerCompanyId: input.companyId,
        scope: value.scope,
        buyerCompanyId: value.buyerCompanyId,
        country: value.country,
        minQty: new Prisma.Decimal(value.minQty),
        price: value.price === null ? null : new Prisma.Decimal(value.price),
        currency: value.currency,
        discountPercent: value.discountPercent === null ? null : new Prisma.Decimal(value.discountPercent),
        unit: value.unit,
        validFrom: value.validFrom,
        validTo: value.validTo,
        note: value.note,
        createdById: input.userId,
      },
      select: { id: true },
    });
    id = created.id;
  }

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "WHOLESALE_PRICE_SET",
    subject: found.product.name,
    meta: {
      scope: value.scope,
      country: value.country ?? undefined,
      minQty: value.minQty,
      price: value.price ?? undefined,
      discountPercent: value.discountPercent ?? undefined,
    },
  });

  await announcePriceChange({
    productId: input.productId,
    productName: found.product.name,
    ownerCompanyId: input.companyId,
    scope: value.scope,
    buyerCompanyId: value.buyerCompanyId,
    actorUserId: input.userId,
  });

  return { ok: true, id };
}

export async function removeWholesaleRow(input: {
  companyId: string;
  productId: string;
  rowId: string;
  userId: string | null;
}): Promise<{ ok: true } | WriteFail> {
  const found = await stewardOf(input.productId);
  if (!found) return fail("not_found");
  if (found.steward !== input.companyId) return fail("not_steward");

  const row = await prisma.wholesalePrice.findFirst({
    where: { id: input.rowId, productId: input.productId },
    select: { id: true, scope: true, buyerCompanyId: true },
  });
  if (!row) return fail("row_unknown");
  await prisma.wholesalePrice.delete({ where: { id: row.id } });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "WHOLESALE_PRICE_REMOVED",
    subject: found.product.name,
    meta: { scope: row.scope },
  });
  await announcePriceChange({
    productId: input.productId,
    productName: found.product.name,
    ownerCompanyId: input.companyId,
    scope: row.scope,
    buyerCompanyId: row.buyerCompanyId,
    actorUserId: input.userId,
  });
  return { ok: true };
}

/** Рекомендованная розничная цена — ориентир продавцу, не требование (открытый вопрос ТЗ). */
export async function setRrp(input: {
  companyId: string;
  productId: string;
  price: string;
  currency: string;
  userId: string | null;
}): Promise<{ ok: true } | WriteFail> {
  const found = await stewardOf(input.productId);
  if (!found) return fail("not_found");
  if (found.steward !== input.companyId) return fail("not_steward");

  const parsed = parseRrp(input.price, input.currency);
  if (!parsed.ok) return fail(parsed.reason);

  await prisma.product.update({
    where: { id: input.productId },
    data: {
      rrpPrice: parsed.value ? new Prisma.Decimal(parsed.value.price) : null,
      rrpCurrency: parsed.value ? parsed.value.currency : null,
    },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "WHOLESALE_RRP_SET",
    subject: found.product.name,
    meta: parsed.value ? { price: parsed.value.price, currency: parsed.value.currency } : { cleared: true },
  });
  return { ok: true };
}

/**
 * Весть и событие о смене прайса (пункт 5 ТЗ: «продавцы получают уведомление заранее»).
 * Строка со `validFrom` в будущем уведомляет сегодня, а действует позже — поэтому весть
 * привязана к записи, а не к наступлению срока.
 */
async function announcePriceChange(input: {
  productId: string;
  productName: string;
  ownerCompanyId: string;
  scope: "ALL" | "DEALERS" | "COMPANY";
  buyerCompanyId: string | null;
  actorUserId: string | null;
}): Promise<void> {
  const audience = await wholesaleAudience(input);
  for (const companyId of audience) {
    const managers = (await sectionManagers(companyId, "supply")).filter((id) => id !== input.actorUserId);
    await notifyWholesale({
      kind: "price_changed",
      userIds: managers,
      companyId,
      productId: input.productId,
      productName: input.productName,
    });
  }
  await emitWholesalePriceEvent({
    productId: input.productId,
    ownerCompanyId: input.ownerCompanyId,
    buyerCompanyIds: audience,
    subject: input.productName,
    data: { productId: input.productId, productName: input.productName, scope: input.scope },
    actorUserId: input.actorUserId,
  });
}

/**
 * Кого касается строка: индивидуальная — названного продавца, общая и дилерская — тех, у
 * кого есть основание покупать. «Всем подряд» не рассылаем: оптовая цена не публична.
 */
async function wholesaleAudience(input: {
  productId: string;
  ownerCompanyId: string;
  scope: "ALL" | "DEALERS" | "COMPANY";
  buyerCompanyId: string | null;
}): Promise<string[]> {
  if (input.scope === "COMPANY") return input.buyerCompanyId ? [input.buyerCompanyId] : [];

  const [offers, approved, dealers] = await Promise.all([
    prisma.productOffer.findMany({ where: { productId: input.productId }, select: { companyId: true }, take: 200 }),
    prisma.sellerAccessRequest.findMany({
      where: { productId: input.productId, status: "APPROVED", revokedAt: null },
      select: { companyId: true },
      take: 200,
    }),
    prisma.companyDealer.findMany({
      where: { ownerCompanyId: input.ownerCompanyId },
      select: { dealerCompanyId: true },
      take: 200,
    }),
  ]);
  const ids = new Set<string>();
  for (const o of offers) ids.add(o.companyId);
  for (const a of approved) ids.add(a.companyId);
  if (input.scope === "DEALERS") {
    const dealerIds = new Set(dealers.map((d) => d.dealerCompanyId));
    for (const id of [...ids]) if (!dealerIds.has(id)) ids.delete(id);
    for (const id of dealerIds) ids.add(id);
  }
  ids.delete(input.ownerCompanyId);
  return [...ids];
}

export type RequestInput = {
  qty: string;
  countries: string[];
  validTo: string | null;
  price: string;
  currency: string;
  note: string;
};

function parseRequestMove(
  input: RequestInput,
): { ok: true; value: { qty: number | null; countries: string[]; validTo: Date | null; price: number | null; currency: string | null; note: string | null } } | WriteFail {
  const qtyRaw = input.qty.trim().replace(",", ".");
  let qty: number | null = null;
  if (qtyRaw !== "") {
    const value = Number(qtyRaw);
    if (!Number.isFinite(value) || value <= 0 || value > 1_000_000_000) return fail("qty_invalid");
    qty = value;
  }

  const countries = [...new Set(input.countries.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (countries.length > MAX_REQUEST_COUNTRIES) return fail("countries_too_many");
  for (const code of countries) {
    if (!COUNTRIES.some((c) => c.code === code)) return fail("country_invalid");
  }

  let validTo: Date | null = null;
  if (input.validTo && input.validTo.trim()) {
    // Дата приходит двумя видами и оба законны: из поля формы — `YYYY-MM-DD`, а из уже
    // записанного торга — полный штамп (карточка отдаёт его как есть, чтобы ход
    // подтверждал прежний срок, а не терял его). Принимаем оба; поймано живым прогоном —
    // ход производителя отвергался «Проверьте дату».
    const raw = input.validTo.trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00.000Z`) : new Date(raw);
    if (Number.isNaN(d.getTime())) return fail("date_invalid");
    validTo = d;
  }

  let price: number | null = null;
  let currency: string | null = null;
  if (input.price.trim() !== "") {
    const parsed = parseAmount(input.price);
    if (parsed === null) return fail("price_invalid");
    price = parsed;
    currency = input.currency.trim().toUpperCase();
    if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) return fail("currency_invalid");
  }

  const note = input.note.trim().slice(0, MAX_REQUEST_NOTE) || null;
  return { ok: true, value: { qty, countries, validTo, price, currency, note } };
}

/** Шаг 1 ТЗ: продавец просит особую цену — количество, страны, срок, обоснование. */
export async function openPriceRequest(input: {
  companyId: string;
  productId: string;
  move: RequestInput;
  userId: string | null;
}): Promise<{ ok: true; id: string } | WriteFail> {
  const found = await stewardOf(input.productId);
  if (!found) return fail("not_found");
  const steward = found.steward;
  if (!steward) return fail("no_steward");
  if (steward === input.companyId) return fail("buyer_is_self");

  // Торг заводит тот, у кого есть основание покупать: иначе цена производителя
  // выспрашивалась бы любым, кто нашёл карточку.
  const { allowed } = await wholesaleVisibleTo(input.productId, input.companyId, steward);
  if (!allowed) return fail("not_allowed");

  const open = await prisma.priceRequest.count({
    where: { productId: input.productId, buyerCompanyId: input.companyId, kind: "WHOLESALE", status: "OPEN" },
  });
  if (open > 0) return fail("already_open");

  const parsed = parseRequestMove(input.move);
  if (!parsed.ok) return parsed;
  if (!parsed.value.note) return fail("note_required");

  const buyer = await prisma.company.findUnique({ where: { id: input.companyId }, select: { displayName: true, legalName: true } });
  const request = await prisma.priceRequest.create({
    data: {
      productId: input.productId,
      kind: "WHOLESALE",
      buyerCompanyId: input.companyId,
      ownerCompanyId: steward,
      qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
      countries: parsed.value.countries,
      validTo: parsed.value.validTo,
      lastSide: "BUYER",
      createdById: input.userId,
      rounds: {
        create: {
          side: "BUYER",
          price: parsed.value.price === null ? null : new Prisma.Decimal(parsed.value.price),
          currency: parsed.value.currency,
          qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
          validTo: parsed.value.validTo,
          note: parsed.value.note,
          authorId: input.userId,
        },
      },
    },
    select: { id: true },
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "PRICE_REQUEST_OPENED",
    subject: found.product.name,
  });
  await notifyWholesale({
    kind: "request_opened",
    userIds: await sectionManagers(steward, "pricing"),
    companyId: steward,
    productId: input.productId,
    productName: found.product.name,
    extra: buyer?.displayName || buyer?.legalName || null,
  });
  return { ok: true, id: request.id };
}

type Side = "BUYER" | "OWNER";

/**
 * Торг оптовый, и дверь ведёт **только** его: розничный торг человека (слайс ER) живёт
 * своей дверью и своим итогом, а права тут спрашиваются у предприятий. Одна дверь — один
 * вид (`kind`), иначе розничная заявка приняла бы ход от имени предприятия-покупателя,
 * которого у неё нет.
 */
async function requestContext(requestId: string, companyId: string) {
  const request = await prisma.priceRequest.findFirst({
    where: { id: requestId, kind: "WHOLESALE" },
    select: {
      id: true,
      productId: true,
      buyerCompanyId: true,
      ownerCompanyId: true,
      status: true,
      lastSide: true,
      product: { select: { name: true } },
    },
  });
  if (!request || !request.buyerCompanyId) return null;
  const buyerCompanyId = request.buyerCompanyId;
  const side: Side | null =
    buyerCompanyId === companyId ? "BUYER" : request.ownerCompanyId === companyId ? "OWNER" : null;
  if (!side) return null;
  return { request: { ...request, buyerCompanyId }, side };
}

/** Ход торга: своё предложение цены (шаг 2 ТЗ — «одобряет, предлагает свою цену или отклоняет»). */
export async function addPriceRound(input: {
  companyId: string;
  requestId: string;
  move: RequestInput;
  userId: string | null;
}): Promise<{ ok: true } | WriteFail> {
  const ctx = await requestContext(input.requestId, input.companyId);
  if (!ctx) return fail("not_found");
  if (!canMove({ status: ctx.request.status, lastSide: ctx.request.lastSide }, ctx.side)) return fail("not_your_move");

  const rounds = await prisma.priceRequestRound.count({ where: { requestId: input.requestId } });
  if (rounds >= MAX_REQUEST_ROUNDS) return fail("too_many_rounds");

  const parsed = parseRequestMove(input.move);
  if (!parsed.ok) return parsed;
  if (parsed.value.price === null && !parsed.value.note) return fail("move_empty");

  await prisma.$transaction([
    prisma.priceRequestRound.create({
      data: {
        requestId: input.requestId,
        side: ctx.side,
        price: parsed.value.price === null ? null : new Prisma.Decimal(parsed.value.price),
        currency: parsed.value.currency,
        qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
        validTo: parsed.value.validTo,
        note: parsed.value.note,
        authorId: input.userId,
      },
    }),
    prisma.priceRequest.update({ where: { id: input.requestId }, data: { lastSide: ctx.side } }),
  ]);

  const other = ctx.side === "BUYER" ? ctx.request.ownerCompanyId : ctx.request.buyerCompanyId;
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "PRICE_REQUEST_ROUND",
    subject: ctx.request.product.name,
    meta: parsed.value.price === null ? {} : { price: parsed.value.price, currency: parsed.value.currency ?? undefined },
  });
  await notifyWholesale({
    kind: "request_round",
    userIds: await sectionManagers(other, ctx.side === "BUYER" ? "pricing" : "supply"),
    companyId: other,
    productId: ctx.request.productId,
    productName: ctx.request.product.name,
  });
  return { ok: true };
}

/**
 * Шаг 3 ТЗ: условия приняты — и становятся **строкой прайса** `scope = COMPANY` со
 * сроком, а не словами в чате. Подписи в смарт-контракт нет: ни одной транзакции проект
 * не отправлял, и это сказано на экране.
 */
export async function acceptPriceRequest(input: {
  companyId: string;
  requestId: string;
  userId: string | null;
}): Promise<{ ok: true; rowId: string } | WriteFail> {
  const ctx = await requestContext(input.requestId, input.companyId);
  if (!ctx) return fail("not_found");

  const view = await readRequest(input.requestId);
  if (!view) return fail("not_found");
  const last = view.rounds.length > 0 ? view.rounds[view.rounds.length - 1] : null;
  if (!canAccept({ status: ctx.request.status, lastSide: ctx.request.lastSide }, ctx.side, last)) {
    return fail("nothing_to_accept");
  }
  const price = last!.price!;
  const currency = last!.currency!;

  const result = await prisma.$transaction(async (tx) => {
    // Гонку двух нажатий снимает условный `updateMany` по прежнему статусу: принять можно
    // один раз, иначе у договора было бы две строки прайса.
    const taken = await tx.priceRequest.updateMany({
      where: { id: input.requestId, status: "OPEN" },
      data: {
        status: "ACCEPTED",
        decidedAt: new Date(),
        decidedById: input.userId,
        lastSide: ctx.side,
      },
    });
    if (taken.count === 0) return null;
    await tx.priceRequestRound.create({
      data: {
        requestId: input.requestId,
        side: ctx.side,
        price: new Prisma.Decimal(price),
        currency,
        authorId: input.userId,
      },
    });
    const row = await tx.wholesalePrice.create({
      data: {
        productId: ctx.request.productId,
        ownerCompanyId: ctx.request.ownerCompanyId,
        scope: "COMPANY",
        buyerCompanyId: ctx.request.buyerCompanyId,
        minQty: last!.qty === null ? new Prisma.Decimal(0) : new Prisma.Decimal(last!.qty),
        price: new Prisma.Decimal(price),
        currency,
        validTo: last!.validTo ?? view.validTo,
        requestId: input.requestId,
        createdById: input.userId,
      },
      select: { id: true },
    });
    return row;
  });
  if (!result) return fail("already_decided");

  const other = ctx.side === "BUYER" ? ctx.request.ownerCompanyId : ctx.request.buyerCompanyId;
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: "PRICE_REQUEST_ACCEPTED",
    subject: ctx.request.product.name,
    meta: { price, currency },
  });
  await notifyWholesale({
    kind: "request_accepted",
    userIds: await sectionManagers(other, ctx.side === "BUYER" ? "pricing" : "supply"),
    companyId: other,
    productId: ctx.request.productId,
    productName: ctx.request.product.name,
    extra: `${price} ${currency}`,
  });
  await emitWholesalePriceEvent({
    productId: ctx.request.productId,
    ownerCompanyId: ctx.request.ownerCompanyId,
    buyerCompanyIds: [ctx.request.buyerCompanyId],
    subject: ctx.request.product.name,
    data: {
      productId: ctx.request.productId,
      productName: ctx.request.product.name,
      scope: "COMPANY",
      price,
      currency,
    },
    actorUserId: input.userId,
  });
  return { ok: true, rowId: result.id };
}

/** Отказ и отзыв просьбы: причина обязательна у отказа — её читает другая сторона. */
export async function closePriceRequest(input: {
  companyId: string;
  requestId: string;
  outcome: "REJECTED" | "WITHDRAWN";
  reason: string;
  userId: string | null;
}): Promise<{ ok: true } | WriteFail> {
  const ctx = await requestContext(input.requestId, input.companyId);
  if (!ctx) return fail("not_found");
  if (ctx.request.status !== "OPEN") return fail("already_decided");
  // Отозвать просьбу вправе только тот, кто её подал; отказать — другая сторона.
  if (input.outcome === "WITHDRAWN" && ctx.side !== "BUYER") return fail("not_your_move");
  if (input.outcome === "REJECTED" && ctx.side !== "OWNER") return fail("not_your_move");

  const reason = input.reason.trim();
  if (input.outcome === "REJECTED" && reason.length < 3) return fail("reason_required");

  const done = await prisma.priceRequest.updateMany({
    where: { id: input.requestId, status: "OPEN" },
    data: {
      status: input.outcome,
      decidedAt: new Date(),
      decidedById: input.userId,
      decisionReason: reason.slice(0, MAX_REQUEST_NOTE) || null,
    },
  });
  if (done.count === 0) return fail("already_decided");

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.userId,
    action: input.outcome === "REJECTED" ? "PRICE_REQUEST_REJECTED" : "PRICE_REQUEST_WITHDRAWN",
    subject: ctx.request.product.name,
  });
  if (input.outcome === "REJECTED") {
    await notifyWholesale({
      kind: "request_rejected",
      userIds: await sectionManagers(ctx.request.buyerCompanyId, "supply"),
      companyId: ctx.request.buyerCompanyId,
      productId: ctx.request.productId,
      productName: ctx.request.product.name,
      extra: reason,
    });
  }
  return { ok: true };
}
