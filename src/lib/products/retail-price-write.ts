/**
 * Запись розничного торга о цене (ТЗ WPP 19.1) — **единственная дверь** (правило BI).
 * Слайс ER.
 *
 * Право здесь не проверяется: у покупателя его заменяет сам вход и то, что заявка его
 * (`buyerUserId`), у продавца спрашивает `canWrite(gate, "pricing")` — цена, а не
 * переписка с покупателем (BQ). Ядро получает уже решённую сторону.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { sectionManagers } from "@/lib/products/wholesale-notify";
import { readRetailRequest, readTradableOffer, retailMoves } from "@/lib/products/retail-price";
import { MAX_REQUEST_NOTE, MAX_REQUEST_ROUNDS } from "@/lib/products/wholesale";
import {
  belowMinPrice,
  canAskPrice,
  isPriceMode,
  replyDeadline,
  type PriceMode,
} from "@/lib/products/price-modes";
import { parseAmount, OFFER_CURRENCIES } from "@/lib/products/offers-rules";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

/** Сторож, а не норма: больше пяти просьб о цене в сутки это не покупка, а поток. */
export const DAILY_PRICE_REQUESTS = 5;

export type RetailFail = { ok: false; reason: string };
const fail = (reason: string): RetailFail => ({ ok: false, reason });

export type RetailMoveInput = {
  qty: string;
  price: string;
  currency: string;
  note: string;
};

function parseMove(
  input: RetailMoveInput,
  mayPrice: boolean,
): { ok: true; value: { qty: number | null; price: number | null; currency: string | null; note: string | null } } | RetailFail {
  const qtyRaw = input.qty.trim().replace(",", ".");
  let qty: number | null = null;
  if (qtyRaw !== "") {
    if (!/^\d+(\.\d{1,3})?$/.test(qtyRaw)) return fail("qty_invalid");
    const value = Number(qtyRaw);
    if (!(value > 0) || value > 1_000_000_000) return fail("qty_invalid");
    qty = value;
  }

  let price: number | null = null;
  let currency: string | null = null;
  if (input.price.trim() !== "") {
    // «По запросу» означает, что расчёт присылает продавец (ТЗ): цена от покупателя тут
    // не принимается вовсе — иначе поле было бы обманкой (правило BI).
    if (!mayPrice) return fail("price_not_allowed");
    const parsed = parseAmount(input.price);
    if (parsed === null) return fail("price_invalid");
    price = parsed;
    currency = input.currency.trim().toUpperCase();
    if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) return fail("currency_invalid");
  }

  const note = input.note.trim().slice(0, MAX_REQUEST_NOTE) || null;
  return { ok: true, value: { qty, price, currency, note } };
}

/** Просьба о цене: шаг 1 торга глазами покупателя. */
export async function openRetailRequest(input: {
  offerId: string;
  userId: string;
  move: RetailMoveInput;
}): Promise<{ ok: true; id: string } | RetailFail> {
  const offer = await readTradableOffer(input.offerId);
  if (!offer) return fail("offer_not_found");
  const mode = offer.priceMode as PriceMode;
  if (!isPriceMode(mode)) return fail("mode_invalid");

  const qtyRaw = input.move.qty.trim().replace(",", ".");
  const qty = qtyRaw === "" ? null : Number(qtyRaw);
  // Акция с отметкой «обсужу весь остаток» (ТЗ 25.3) открывает торг при любом режиме:
  // инструмент называется «договорная цена на весь остаток», и выражается он тем же
  // торгом раундами, а не второй моделью.
  const bulk = offer.offerPromos.length > 0;
  // Смешанный режим торгуется только от названного объёма: ниже порога цена
  // фиксированная, и торг там означал бы, что витринная цена ничего не значит.
  if (!bulk && !canAskPrice({ priceMode: mode, negotiateFromQty: offer.negotiateFromQty === null ? null : Number(offer.negotiateFromQty) }, qty)) {
    return fail("not_negotiable");
  }

  // При выкупе остатка покупатель вправе назвать свою цену (ТЗ 25.3 «с предложением
  // цены»), даже если обычный режим предложения фиксированный.
  const parsed = parseMove(input.move, bulk || mode === "NEGOTIABLE" || mode === "MIXED");
  if (!parsed.ok) return parsed;
  if (!parsed.value.note) return fail("note_required");

  // Минимум продавца отвергает предложение **при вводе** (ТЗ 19.1): отказ, который робот
  // напишет через секунду, читался бы как ошибка формы, а не как правило продавца. Само
  // число покупателю не показывается — иначе торг превращается в «назови минимум».
  if (belowMinPrice({ negotiateMinPrice: offer.negotiateMinPrice === null ? null : Number(offer.negotiateMinPrice) }, parsed.value.price)) {
    return fail("below_min");
  }

  // Одна открытая заявка на пару «покупатель × предложение»: двух открытых быть не
  // может, иначе человек принимает не ту, которую читал (прецедент BM).
  const open = await prisma.priceRequest.count({
    where: { kind: "RETAIL", offerId: offer.id, buyerUserId: input.userId, status: "OPEN" },
  });
  if (open > 0) return fail("already_open");

  const since = new Date(Date.now() - 24 * 3600_000);
  const today = await prisma.priceRequest.count({
    where: { kind: "RETAIL", buyerUserId: input.userId, createdAt: { gte: since } },
  });
  if (today >= DAILY_PRICE_REQUESTS) return fail("daily_limit");

  const now = new Date();
  const request = await prisma.priceRequest.create({
    data: {
      kind: "RETAIL",
      productId: offer.productId,
      offerId: offer.id,
      buyerUserId: input.userId,
      ownerCompanyId: offer.companyId,
      qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
      countries: [],
      // Срок ответа — обещание продавца (`negotiateReplyHours`). Просрочка видна словами
      // и заявку не закрывает: автозакрытие убило бы живой разговор (разборы EA и EF).
      replyBy: replyDeadline(offer.negotiateReplyHours, now),
      lastSide: "BUYER",
      createdById: input.userId,
      rounds: {
        create: {
          side: "BUYER",
          price: parsed.value.price === null ? null : new Prisma.Decimal(parsed.value.price),
          currency: parsed.value.currency,
          qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
          note: parsed.value.note,
          authorId: input.userId,
        },
      },
    },
    select: { id: true },
  });

  await notifyRetail({
    kind: "opened",
    userIds: await sectionManagers(offer.companyId, "pricing"),
    requestId: request.id,
    companyId: offer.companyId,
    productName: offer.product.name,
    extra: null,
  });
  return { ok: true, id: request.id };
}

type Side = "BUYER" | "OWNER";

/** Кто перед нами и годна ли заявка. Сторону решает ядро, а не браузер. */
async function context(requestId: string, actor: { userId: string; companyId: string | null }) {
  const request = await readRetailRequest(requestId);
  if (!request) return null;
  const side: Side | null =
    actor.companyId && request.sellerCompanyId === actor.companyId
      ? "OWNER"
      : request.buyerUserId === actor.userId
        ? "BUYER"
        : null;
  if (!side) return null;
  return { request, side };
}

/** Ход торга: встречное предложение или расчёт продавца. */
export async function addRetailRound(input: {
  requestId: string;
  userId: string;
  companyId: string | null;
  move: RetailMoveInput;
}): Promise<{ ok: true } | RetailFail> {
  const ctx = await context(input.requestId, input);
  if (!ctx) return fail("not_found");
  const moves = retailMoves(ctx.request, ctx.side);
  if (!moves.canMove) return fail("not_your_move");
  if (ctx.request.rounds.length >= MAX_REQUEST_ROUNDS) return fail("too_many_rounds");

  const parsed = parseMove(input.move, moves.mayPrice);
  if (!parsed.ok) return parsed;
  if (parsed.value.price === null && !parsed.value.note) return fail("move_empty");

  // Минимум продавца держит и встречное предложение покупателя: иначе правило обходится
  // вторым ходом (дословно дефект DV, где отзыв обходился новой строкой цены).
  if (ctx.side === "BUYER" && ctx.request.offerId) {
    const offer = await prisma.productOffer.findUnique({
      where: { id: ctx.request.offerId },
      select: { negotiateMinPrice: true },
    });
    if (
      offer &&
      belowMinPrice(
        { negotiateMinPrice: offer.negotiateMinPrice === null ? null : Number(offer.negotiateMinPrice) },
        parsed.value.price,
      )
    ) {
      return fail("below_min");
    }
  }

  await prisma.$transaction([
    prisma.priceRequestRound.create({
      data: {
        requestId: input.requestId,
        side: ctx.side,
        price: parsed.value.price === null ? null : new Prisma.Decimal(parsed.value.price),
        currency: parsed.value.currency,
        qty: parsed.value.qty === null ? null : new Prisma.Decimal(parsed.value.qty),
        note: parsed.value.note,
        authorId: input.userId,
      },
    }),
    prisma.priceRequest.update({ where: { id: input.requestId }, data: { lastSide: ctx.side } }),
  ]);

  if (ctx.side === "OWNER") {
    await logCompanyAction({
      companyId: ctx.request.sellerCompanyId,
      actorUserId: input.userId,
      action: "PRICE_REQUEST_ROUND",
      subject: ctx.request.productSlug,
      meta: parsed.value.price === null ? {} : { price: parsed.value.price, currency: parsed.value.currency ?? undefined },
    });
    await notifyRetail({
      kind: "round_seller",
      userIds: [ctx.request.buyerUserId],
      requestId: ctx.request.id,
      companyId: null,
      productName: ctx.request.productName,
      extra: parsed.value.price === null ? null : `${parsed.value.price} ${parsed.value.currency ?? ""}`.trim(),
    });
  } else {
    await notifyRetail({
      kind: "round_buyer",
      userIds: await sectionManagers(ctx.request.sellerCompanyId, "pricing"),
      requestId: ctx.request.id,
      companyId: ctx.request.sellerCompanyId,
      productName: ctx.request.productName,
      extra: null,
    });
  }
  return { ok: true };
}

/**
 * Согласие: итог становится **согласованной ценой в самой заявке**, а не строкой прайса
 * (прайс читают заказы поставщику, и розничная цена человека исказила бы закупку).
 * Это документ: покупатель предъявляет его продавцу, а кассир вправе продать по нему —
 * касса уже разрешает понижение цены рукой (CK). Автоматической связи с кассой нет:
 * кассе покупатель неизвестен до чека.
 */
export async function acceptRetailRequest(input: {
  requestId: string;
  userId: string;
  companyId: string | null;
}): Promise<{ ok: true } | RetailFail> {
  const ctx = await context(input.requestId, input);
  if (!ctx) return fail("not_found");
  const moves = retailMoves(ctx.request, ctx.side);
  if (!moves.canAccept) return fail("nothing_to_accept");
  const last = ctx.request.rounds[ctx.request.rounds.length - 1];
  const price = last.price!;
  const currency = last.currency!;
  const qty = last.qty ?? ctx.request.qty;

  // Срок действия согласованной цены: обещание на один день без срока было бы вечным, а
  // вечная персональная цена — это прайс, которого у розницы нет. Берём 30 суток и
  // говорим это словами на экране.
  const until = new Date(Date.now() + 30 * 24 * 3600_000);

  const taken = await prisma.priceRequest.updateMany({
    where: { id: input.requestId, status: "OPEN" },
    data: {
      status: "ACCEPTED",
      decidedAt: new Date(),
      decidedById: input.userId,
      lastSide: ctx.side,
      agreedPrice: new Prisma.Decimal(price),
      agreedCurrency: currency,
      agreedQty: qty === null ? null : new Prisma.Decimal(qty),
      agreedUntil: until,
    },
  });
  // Гонку двух нажатий снимает условный `updateMany` по прежнему статусу: принять можно
  // один раз, иначе у договора было бы две согласованные цены.
  if (taken.count === 0) return fail("already_decided");

  await prisma.priceRequestRound.create({
    data: {
      requestId: input.requestId,
      side: ctx.side,
      price: new Prisma.Decimal(price),
      currency,
      authorId: input.userId,
    },
  });
  await logCompanyAction({
    companyId: ctx.request.sellerCompanyId,
    actorUserId: ctx.side === "OWNER" ? input.userId : null,
    action: "PRICE_REQUEST_ACCEPTED",
    subject: ctx.request.productSlug,
    meta: { price, currency, retail: true },
  });
  await notifyRetail({
    kind: "accepted",
    userIds:
      ctx.side === "OWNER"
        ? [ctx.request.buyerUserId]
        : await sectionManagers(ctx.request.sellerCompanyId, "pricing"),
    requestId: ctx.request.id,
    companyId: ctx.side === "OWNER" ? null : ctx.request.sellerCompanyId,
    productName: ctx.request.productName,
    extra: `${price} ${currency}`,
  });
  return { ok: true };
}

/** Отказ продавца и отзыв покупателем. Причина обязательна у отказа — её читает другая сторона. */
export async function closeRetailRequest(input: {
  requestId: string;
  userId: string;
  companyId: string | null;
  outcome: "REJECTED" | "WITHDRAWN";
  reason: string;
}): Promise<{ ok: true } | RetailFail> {
  const ctx = await context(input.requestId, input);
  if (!ctx) return fail("not_found");
  if (ctx.request.status !== "OPEN") return fail("already_decided");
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

  if (input.outcome === "REJECTED") {
    await logCompanyAction({
      companyId: ctx.request.sellerCompanyId,
      actorUserId: input.userId,
      action: "PRICE_REQUEST_REJECTED",
      subject: ctx.request.productSlug,
    });
    await notifyRetail({
      kind: "rejected",
      userIds: [ctx.request.buyerUserId],
      requestId: ctx.request.id,
      companyId: null,
      productName: ctx.request.productName,
      extra: reason,
    });
  }
  return { ok: true };
}

type RetailNotifyKind = "opened" | "round_seller" | "round_buyer" | "accepted" | "rejected";

/**
 * Вести — теми же каналами, что приглашение в команду, и **на языке кабинета
 * получателя** (прецедент письма сброса пароля). Сбой вести торг не роняет: цена дороже
 * письма о ней (правило `logCompanyAction` в BE).
 */
async function notifyRetail(input: {
  kind: RetailNotifyKind;
  userIds: readonly string[];
  requestId: string;
  /** Предприятие-продавец: ему заявка открывается в его кабинете, покупателю — в своём. */
  companyId: string | null;
  productName: string;
  extra: string | null;
}): Promise<void> {
  const targets = [...new Set(input.userIds.filter(Boolean))];
  if (targets.length === 0) return;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = input.companyId
        ? `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/price-requests`
        : `${SITE_ORIGIN}/${locale}/cabinet/price-requests/${input.requestId}`;
      const vars = { product: input.productName, extra: input.extra ?? "" };
      const subject = await rawMessage(locale, `notify.priceRequest.${input.kind}.subject`, vars);
      const body = await rawMessage(locale, `notify.priceRequest.${input.kind}.body`, vars);
      await notifyUser({ source: "market", userId: user.id, subject, text: [body, url].filter(Boolean).join("\n\n"), url });
    }
  } catch (error) {
    console.error("retail_price_notify_failed", input.kind, input.requestId, error);
  }
}
