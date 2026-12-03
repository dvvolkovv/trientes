"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { postOrderEvent } from "@/lib/orders/events";
import { pairHasActiveOrder } from "@/lib/orders/stats";
import {
  ACTIVE_STATUSES,
  canAct,
  statusAfterScore,
  validateCall,
  validateNotes,
  validateQuote,
  validateReason,
  validateScore,
  type OrderAction,
  type OrderSide,
  type OrderStatus,
  type QuoteLineInput,
} from "@/lib/orders/rules";

/**
 * Шаги заказа услуги (слайс DE). Денег тут нет ни в одном действии: смета
 * подписывается, но сумма не блокируется, акт подписывается, но списания нет —
 * и каждое такое место на экране говорит это словами.
 *
 * Правила — чистые функции `src/lib/orders/rules.ts`, и те же, которыми экран
 * решает, какие кнопки рисовать: вторая копия правила в браузере разошлась бы с
 * первой (решение BF о переходах задачи).
 */

export type OrderFail = {
  ok: false;
  reason: string;
};

export type OrderResult = { ok: true; orderId: string } | OrderFail;

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function startOfToday(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

type Loaded = {
  id: string;
  number: number;
  threadId: string;
  status: OrderStatus;
  side: OrderSide;
  actorUserId: string;
  otherUserId: string;
  specialistUserId: string;
  customerUserId: string;
  hasSurvey: boolean;
  hasSignedQuote: boolean;
  rated: boolean;
};

/** Загрузка заказа вместе с моей стороной и правом на действие — одной дверью. */
async function load(orderId: unknown, userId: string, action: OrderAction): Promise<Loaded | OrderFail> {
  const id = typeof orderId === "string" ? orderId : "";
  const row = await prisma.serviceOrder.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      threadId: true,
      status: true,
      specialistUserId: true,
      customerUserId: true,
      surveyAt: true,
      ratedAt: true,
      quotes: { where: { signedAt: { not: null } }, select: { id: true } },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  const side: OrderSide | null =
    row.specialistUserId === userId ? "SPECIALIST" : row.customerUserId === userId ? "CUSTOMER" : null;
  // Третьей стороны у заказа нет: незваный не видит его вовсе (правило DB).
  if (!side) return { ok: false, reason: "not_found" };
  const ctx = {
    hasSurvey: row.surveyAt !== null,
    hasSignedQuote: row.quotes.length > 0,
    rated: row.ratedAt !== null,
  };
  if (!canAct(row.status as OrderStatus, action, side, ctx)) return { ok: false, reason: "not_allowed" };
  return {
    id: row.id,
    number: row.number,
    threadId: row.threadId,
    status: row.status as OrderStatus,
    side,
    actorUserId: userId,
    otherUserId: side === "SPECIALIST" ? row.customerUserId : row.specialistUserId,
    specialistUserId: row.specialistUserId,
    customerUserId: row.customerUserId,
    ...ctx,
  };
}

function done(order: { id: string }): OrderResult {
  revalidatePath("/", "layout");
  return { ok: true, orderId: order.id };
}

/**
 * Вызов (ТЗ, шаг 1). Нитка разговора одна на пару (DB): заказ ложится в неё
 * карточкой, а не открывает второй чат.
 */
export async function callSpecialist(
  usernameRaw: unknown,
  input: { title?: unknown; details?: unknown; address?: unknown; preferredAt?: unknown },
): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const username = typeof usernameRaw === "string" ? usernameRaw.trim().toLowerCase() : "";
  if (!username) return { ok: false, reason: "not_found" };

  const pro = await prisma.user.findFirst({
    where: { username },
    select: { id: true, specialistProfile: { select: { id: true, enabled: true } } },
  });
  if (!pro || !pro.specialistProfile) return { ok: false, reason: "not_found" };

  const [todayCalls, pairActive, proActive] = await Promise.all([
    prisma.serviceOrder.count({
      where: { customerUserId: userId, createdAt: { gte: startOfToday() } },
    }),
    pairHasActiveOrder(pro.id, userId),
    prisma.serviceOrder.count({
      where: { specialistUserId: pro.id, status: { in: [...ACTIVE_STATUSES] } },
    }),
  ]);

  const check = validateCall(
    {
      title: str(input.title, 400),
      details: str(input.details, 4000),
      address: str(input.address, 400),
      preferredAt: str(input.preferredAt, 20),
    },
    {
      self: pro.id === userId,
      profileEnabled: pro.specialistProfile.enabled,
      todayCalls,
      pairActive,
      proActive,
      now: new Date(),
    },
  );
  if (!check.ok) return { ok: false, reason: check.reason };

  const created = await prisma.$transaction(async (tx) => {
    const thread =
      (await tx.specialistThread.findUnique({
        where: {
          specialistUserId_customerUserId: { specialistUserId: pro.id, customerUserId: userId },
        },
        select: { id: true },
      })) ??
      (await tx.specialistThread.create({
        data: { specialistUserId: pro.id, customerUserId: userId },
        select: { id: true },
      }));
    // Номер растёт `increment`-ом внутри транзакции: два одновременных вызова
    // номера не повторят (приём нумерации чеков CK).
    const profile = await tx.specialistProfile.update({
      where: { id: pro.specialistProfile!.id },
      data: { orderSeq: { increment: 1 } },
      select: { orderSeq: true },
    });
    return tx.serviceOrder.create({
      data: {
        number: profile.orderSeq,
        specialistUserId: pro.id,
        customerUserId: userId,
        threadId: thread.id,
        title: check.value.title,
        details: check.value.details,
        address: check.value.address,
        preferredAt: check.value.preferredAt,
      },
      select: { id: true, number: true, threadId: true },
    });
  });

  await postOrderEvent({
    orderId: created.id,
    threadId: created.threadId,
    number: created.number,
    side: "CUSTOMER",
    actorUserId: userId,
    otherUserId: pro.id,
    event: "REQUESTED",
  });
  return done(created);
}

/**
 * Подтверждение выезда (ТЗ, шаг 1). От имени какого предприятия человек берёт
 * заказ, выбирает **он**, а не заказчик: ТЗ отдаёт предприятию основную оплату, и
 * получателя называет исполнитель. Одна отметка подставляется сама, нескольких —
 * выбирает из своих.
 */
export async function acceptOrder(orderId: unknown, companyIdRaw?: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "accept");
  if ("ok" in order) return order;

  const marks = await prisma.companyMember.findMany({
    where: { userId, canActForCompany: true, company: PUBLIC_COMPANY },
    select: { companyId: true, company: { select: { displayName: true, legalName: true } } },
  });
  const wanted = typeof companyIdRaw === "string" ? companyIdRaw : "";
  const pick = wanted
    ? marks.find((m) => m.companyId === wanted)
    : marks.length === 1
      ? marks[0]
      : undefined;
  // Названный, но чужой идентификатор — отказ вслух, а не молчаливое «от своего
  // имени»: получатель оплаты не угадывается.
  if (wanted && !pick) return { ok: false, reason: "company_not_allowed" };

  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: {
      status: "ACCEPTED",
      acceptedAt: new Date(),
      companyId: pick?.companyId ?? null,
      // Имя снимком: предприятие переименуют, а в заказе должно остаться то, что
      // видел заказчик.
      companyName: pick ? (pick.company.displayName || pick.company.legalName) : null,
    },
  });
  await postOrderEvent({ ...eventArgs(order), event: "ACCEPTED" });
  return done(order);
}

function eventArgs(order: Loaded) {
  return {
    orderId: order.id,
    threadId: order.threadId,
    number: order.number,
    side: order.side,
    actorUserId: order.actorUserId,
    otherUserId: order.otherUserId,
  };
}

export async function declineOrder(orderId: unknown, reasonRaw: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "decline");
  if ("ok" in order) return order;
  const reason = validateReason(str(reasonRaw, 400));
  if (!reason.ok) return { ok: false, reason: reason.reason };
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { status: "DECLINED", declinedAt: new Date(), declineReason: reason.value },
  });
  await postOrderEvent({ ...eventArgs(order), event: "DECLINED" });
  return done(order);
}

/**
 * Отмена. Разрешена обеим сторонам до подписанного акта: запретить её в работе
 * значило бы оставлять заказ висеть вечно, а висящий заказ хуже отменённого с
 * причиной. До подтверждения выезда причина не нужна — отменять нечего.
 */
export async function cancelOrder(orderId: unknown, reasonRaw: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "cancel");
  if ("ok" in order) return order;
  const raw = str(reasonRaw, 400);
  let reason: string | null = null;
  if (order.status !== "REQUESTED") {
    const check = validateReason(raw);
    if (!check.ok) return { ok: false, reason: check.reason };
    reason = check.value;
  } else {
    reason = raw.trim() || null;
  }
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: order.side, cancelReason: reason },
  });
  await postOrderEvent({ ...eventArgs(order), event: "CANCELLED" });
  return done(order);
}

/**
 * Дефектовка (ТЗ, шаг 2). Статус не меняется: дефектовка — документ, а не шаг
 * лестницы. Дополняется, пока смета не подписана.
 */
export async function saveSurvey(orderId: unknown, notesRaw: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "survey");
  if ("ok" in order) return order;
  const notes = validateNotes(str(notesRaw, 4000));
  if (!notes.ok) return { ok: false, reason: notes.reason };
  const first = !order.hasSurvey;
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { surveyAt: new Date(), surveyNotes: notes.value },
  });
  // Карточка в разговор — только на первую дефектовку: правка той же ведомости
  // не новый документ, а уточнение (решение BQ о письме на каждую фразу).
  if (first) await postOrderEvent({ ...eventArgs(order), event: "SURVEYED" });
  return done(order);
}

/**
 * Смета (ТЗ, шаг 3). Доп. работы — новая версия: подписанная смета неизменяема, а
 * итог работы — сумма подписанных смет.
 */
export async function issueQuote(
  orderId: unknown,
  input: { currency?: unknown; note?: unknown; lines?: unknown },
): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "quote");
  if ("ok" in order) return order;

  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  const lines: QuoteLineInput[] = rawLines.slice(0, 100).map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return {
      name: str(r.name, 400),
      qty: str(r.qty, 20),
      unit: str(r.unit, 20),
      price: str(r.price, 20),
    };
  });
  const check = validateQuote({ currency: str(input.currency, 10), note: str(input.note, 4000), lines });
  if (!check.ok) return { ok: false, reason: check.reason };

  await prisma.$transaction(async (tx) => {
    // Неподписанная смета заменяется, а не копится: двух ждущих подписи смет не
    // бывает — иначе заказчик подписывает ту, которую выбрал не он (приём BM о
    // ждущей правке карточки).
    await tx.serviceOrderQuote.deleteMany({ where: { orderId: order.id, signedAt: null, declinedAt: null } });
    const last = await tx.serviceOrderQuote.findFirst({
      where: { orderId: order.id },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    await tx.serviceOrderQuote.create({
      data: {
        orderId: order.id,
        version: (last?.version ?? 0) + 1,
        currency: check.value.currency,
        lines: check.value.lines,
        total: check.value.total,
        note: check.value.note,
      },
    });
    await tx.serviceOrder.update({ where: { id: order.id }, data: { status: "QUOTED" } });
  });
  await postOrderEvent({ ...eventArgs(order), event: "QUOTED" });
  return done(order);
}

/**
 * Подпись сметы заказчиком. **Сумма не блокируется:** предавторизации у службы
 * оплаты нет ни одного состояния, и на экране это сказано словами.
 */
export async function signQuote(orderId: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "sign_quote");
  if ("ok" in order) return order;
  const pending = await prisma.serviceOrderQuote.findFirst({
    where: { orderId: order.id, signedAt: null, declinedAt: null },
    select: { id: true },
  });
  if (!pending) return { ok: false, reason: "no_quote" };
  await prisma.$transaction([
    prisma.serviceOrderQuote.update({ where: { id: pending.id }, data: { signedAt: new Date() } }),
    prisma.serviceOrder.update({ where: { id: order.id }, data: { status: "IN_PROGRESS" } }),
  ]);
  await postOrderEvent({ ...eventArgs(order), event: "QUOTE_SIGNED" });
  return done(order);
}

/** Отказ от сметы возвращает заказ на шаг назад, а не закрывает его. */
export async function declineQuote(orderId: unknown, reasonRaw: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "decline_quote");
  if ("ok" in order) return order;
  const reason = validateReason(str(reasonRaw, 400));
  if (!reason.ok) return { ok: false, reason: reason.reason };
  const pending = await prisma.serviceOrderQuote.findFirst({
    where: { orderId: order.id, signedAt: null, declinedAt: null },
    select: { id: true },
  });
  if (!pending) return { ok: false, reason: "no_quote" };
  await prisma.$transaction([
    prisma.serviceOrderQuote.update({
      where: { id: pending.id },
      data: { declinedAt: new Date(), declineReason: reason.value },
    }),
    prisma.serviceOrder.update({
      where: { id: order.id },
      // Подписанная смета уже есть — значит работа идёт, и отказ от доп. работ
      // возвращает заказ в работу, а не к согласованию первой сметы.
      data: { status: order.hasSignedQuote ? "IN_PROGRESS" : "ACCEPTED" },
    }),
  ]);
  await postOrderEvent({ ...eventArgs(order), event: "QUOTE_DECLINED" });
  return done(order);
}

/** Акт (ТЗ, шаг 5). Заметки обязательны, снимки — нет. */
export async function issueAct(orderId: unknown, notesRaw: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "act");
  if ("ok" in order) return order;
  const notes = validateNotes(str(notesRaw, 4000));
  if (!notes.ok) return { ok: false, reason: notes.reason };
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { status: "ACT_PENDING", actIssuedAt: new Date(), actNotes: notes.value },
  });
  await postOrderEvent({ ...eventArgs(order), event: "ACT_ISSUED" });
  return done(order);
}

/**
 * Подпись акта заказчиком. **Списания нет:** деньги идут вне платформы, и на
 * экране это сказано словами.
 */
export async function signAct(orderId: unknown): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "sign_act");
  if ("ok" in order) return order;
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { status: "DONE", actSignedAt: new Date() },
  });
  await postOrderEvent({ ...eventArgs(order), event: "ACT_SIGNED" });
  return done(order);
}

/**
 * Оценка (ТЗ, шаг 6). Ниже 80 — спор: технадзора в слайсе нет честно (кто он на
 * платформе и кто платит за проверку, ТЗ оставляет открытым вопросом), поэтому
 * заказ получает отметку, обе стороны её видят, и оценка **всё равно идёт в
 * рейтинг** — это мнение заказчика.
 */
export async function rateOrder(
  orderId: unknown,
  scoreRaw: unknown,
  reviewRaw: unknown,
): Promise<OrderResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const order = await load(orderId, userId, "rate");
  if ("ok" in order) return order;
  const check = validateScore(str(scoreRaw, 10), str(reviewRaw, 2000));
  if (!check.ok) return { ok: false, reason: check.reason };
  const status = statusAfterScore(check.value.score);
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: {
      score: check.value.score,
      reviewText: check.value.review,
      ratedAt: new Date(),
      status,
    },
  });
  await postOrderEvent({ ...eventArgs(order), event: "RATED" });
  if (status === "DISPUTED") await postOrderEvent({ ...eventArgs(order), event: "DISPUTED" });
  return done(order);
}
