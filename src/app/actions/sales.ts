"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NegativeBalance, applyDeltas, type AppliedDelta } from "@/lib/warehouse/apply";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { emitStockEvents } from "@/lib/automation/stock-emit";
import { readTillProducts } from "@/lib/sales/read";
import {
  cancelAllowed,
  canClaimReceipt,
  saleRightsFor,
  stockDeltas,
  validateSale,
  type SaleLineInput,
} from "@/lib/sales/rules";
import { generateReceiptToken, hashReceiptToken, receiptExpiry, receiptUrl } from "@/lib/sales/token";
import { issuePassesTx } from "@/lib/passes/issue";
import { grantCourseAccessForSaleTx, revokeCourseAccessForSaleTx } from "@/lib/courses/access";
import { notifyPassIssued } from "@/lib/passes/notify";
import { MAX_PASSES_PER_SALE_LINE, activationExpiry } from "@/lib/passes/rules";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export type SaleFormInput = {
  warehouseId: string | null;
  lines: SaleLineInput[];
  /**
   * Адрес покупателя для абонемента (слайс DJ): продажа строки типа `PASS` выпускает
   * абонемент сама и письмо с кодом уходит сразу — у кассира нет второго нажатия,
   * которое можно забыть. Нет адреса — код виден продавцу на экране и в кабинете.
   */
  passEmail?: string | null;
  passName?: string | null;
  payment: string;
  payCoin: string | null;
  payRate: string | null;
  payCoinAmount: string | null;
  payAddress: string | null;
  payTxHash: string | null;
  payNote: string | null;
  note: string | null;
};

/**
 * Запись чека: строки, движения с полки и номер — одной транзакцией. Чек без движений
 * оставил бы склад врать, движения без чека были бы необъяснимы, а номер, выданный
 * вне транзакции, повторился бы у двух кассиров.
 *
 * Товар уходит обычным `ISSUE` через `applyDeltas` — у остатка один автор (BI), поэтому
 * касса не может увести полку в минус и сверка `scripts/stock-audit.ts` сходится без
 * правок.
 */
export async function recordSale(companyId: string, locale: string, input: SaleFormInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  // Полка — своя, живая и в участке сотрудника.
  let warehouse: { id: string; pointId: string | null } | null = null;
  if (input.warehouseId) {
    warehouse = await prisma.warehouse.findFirst({
      where: { id: input.warehouseId, companyId, archivedAt: null, kind: "SHELF" },
      select: { id: true, pointId: true },
    });
    if (!warehouse) return fail("warehouse_unknown");
    if (!pointScopeAllows(gate!.pointScope, warehouse.pointId)) return fail("forbidden");
  }

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [offers, salesToday, taxOwner] = await Promise.all([
    readTillProducts(companyId, warehouse?.id ?? null),
    prisma.sale.count({ where: { companyId, createdAt: { gte: startOfDay } } }),
    // Режим и номер плательщика — снимок дня продажи: завтра продавец снимется с учёта,
    // а чек останется прежним (слайс DR).
    prisma.company.findUnique({ where: { id: companyId }, select: { taxRegime: true, taxNumber: true } }),
  ]);

  const parsed = validateSale(
    {
      lines: input.lines,
      payment: input.payment,
      payCoin: input.payCoin,
      payRate: input.payRate,
      payCoinAmount: input.payCoinAmount,
      payAddress: input.payAddress,
      payTxHash: input.payTxHash,
      hasShelf: Boolean(warehouse),
    },
    {
      offers,
      salesToday,
      taxRegime: taxOwner?.taxRegime ?? "UNSPECIFIED",
      // Полка продажи: привязанная к складу акция действует только на ней (слайс EU).
      warehouseId: warehouse?.id ?? null,
    },
  );
  if (!parsed.ok) return fail(parsed.reason);
  const sale = parsed.value;

  const deltas = stockDeltas(sale.lines);
  // Ранняя проверка остатка — чтобы отказать словами, ничего не записав. Решающей она
  // быть не может: настоящий охранник — получившееся число внутри транзакции.
  if (deltas.length > 0 && warehouse) {
    // stock-all: остаток считается **по партии**, а просрочку отсекает `validateSale`
    // своим кодом (`lot_expired`) — иначе отказ был бы «не хватает» вместо «просрочено».
    const have = await prisma.stockBalance.findMany({
      where: { warehouseId: warehouse.id, productId: { in: deltas.map((d) => d.productId) } },
      select: { productId: true, lotId: true, qty: true },
    });
    // Остаток считается по партии (слайс EY): у товара с партиями «на полке десять» не
    // значит «десять в этой партии».
    const map = new Map(have.map((b) => [`${b.productId}|${b.lotId ?? ""}`, Number(b.qty)]));
    for (const d of deltas) {
      if ((map.get(`${d.productId}|${d.lotId ?? ""}`) ?? 0) - d.qty < 0) return fail("insufficient_stock");
    }
  }

  const token = generateReceiptToken();

  const applied: AppliedDelta[] = [];
  const issuedPasses: {
    id: string;
    number: number;
    code: string;
    productName: string;
    totalVisits: number | null;
    validDays: number | null;
  }[] = [];
  try {
    const created = await prisma.$transaction(async (tx) => {
      // Номер — `increment` по строке предприятия: строка блокируется, два кассира
      // номера не повторят.
      const company = await tx.company.update({
        where: { id: companyId },
        data: { saleSeq: { increment: 1 } },
        select: { saleSeq: true },
      });
      const row = await tx.sale.create({
        data: {
          companyId,
          number: company.saleSeq,
          warehouseId: warehouse?.id ?? null,
          pointId: warehouse?.pointId ?? null,
          currency: sale.totals.currency,
          listTotal: new Prisma.Decimal(sale.totals.listTotal),
          total: new Prisma.Decimal(sale.totals.total),
          cashbackTotal: new Prisma.Decimal(sale.totals.cashbackTotal),
          taxTotal: new Prisma.Decimal(sale.totals.taxTotal),
          taxRegime: taxOwner?.taxRegime ?? "UNSPECIFIED",
          // Номер печатается только у плательщика: документ с НДС обязан называть
          // плательщика, а у неплательщика печатать его незачем.
          taxNumber: taxOwner?.taxRegime === "VAT" ? (taxOwner.taxNumber ?? null) : null,
          payment: sale.payment,
          payCoin: sale.payCoin,
          payRate: sale.payRate === null ? null : new Prisma.Decimal(sale.payRate),
          payCoinAmount: sale.payCoinAmount === null ? null : new Prisma.Decimal(sale.payCoinAmount),
          payAddress: sale.payAddress,
          payTxHash: sale.payTxHash,
          payNote: input.payNote?.trim() || null,
          note: input.note?.trim() || null,
          receiptTokenHash: hashReceiptToken(token),
          receiptExpiresAt: receiptExpiry(),
          createdById: userId,
          lines: {
            create: sale.lines.map((l) => ({
              productId: l.productId,
              name: l.name,
              unit: l.unit,
              qty: new Prisma.Decimal(l.qty),
              listPrice: new Prisma.Decimal(l.listPrice),
              price: new Prisma.Decimal(l.price),
              cashbackPercent: l.cashbackPercent === null ? null : new Prisma.Decimal(l.cashbackPercent),
              cashbackAmount: new Prisma.Decimal(l.cashbackAmount),
              taxPercent: l.taxPercent === null ? null : new Prisma.Decimal(l.taxPercent),
              taxAmount: new Prisma.Decimal(l.taxAmount),
              // По какой акции продано (ТЗ WPP 25.3), слайс EU: цена и ставка уже лежат
              // снимком, а ссылка отвечает на вопрос «по какой уценке ушёл товар».
              offerPromoId: l.salePromoId,
              // Партия (слайс EY): ссылка плюс снимок кода и срока — партию могут
              // архивировать, а чек неизменяем.
              lotId: l.lotId,
              lotCode: l.lotCode,
              lotExpiresAt: l.lotExpiresAt,
            })),
          },
        },
        select: { id: true, number: true },
      });

      for (const d of deltas) {
        await tx.stockMovement.create({
          data: {
            companyId,
            productId: d.productId,
            kind: "ISSUE",
            status: "DONE",
            fromWarehouseId: warehouse!.id,
            qty: new Prisma.Decimal(d.qty),
            lotId: d.lotId,
            saleId: row.id,
            createdById: userId,
          },
        });
        applied.push(
          ...(await applyDeltas(
            tx,
            d.productId,
            [{ warehouseId: warehouse!.id, delta: -d.qty, lotId: d.lotId }],
            "ISSUE",
          )),
        );
      }

      // Абонементы: «деньги попали» — это тот же факт, что записанный чек, и выпуск идёт
      // в его транзакции. Половина факта (чек без абонемента) хуже, чем ни одной.
      // Количество в строке — число абонементов: продали три — выпускаем три.
      for (const line of sale.lines) {
        const offer = offers.find((o) => o.productId === line.productId);
        if (!offer || offer.kind !== "PASS") continue;
        const count = Math.min(Math.round(line.qty), MAX_PASSES_PER_SALE_LINE);
        if (count < 1) continue;
        issuedPasses.push(
          ...(await issuePassesTx(
            tx,
            {
              companyId,
              productId: offer.productId,
              offerId: offer.offerId,
              totalVisits: offer.passVisits,
              validDays: offer.passValidDays,
              appliesToProductId: offer.passAppliesToProductId,
              issuedToName: input.passName?.trim() || null,
              issuedToEmail: input.passEmail?.trim() || null,
              saleId: row.id,
              issuedById: userId,
            },
            count,
          )).map((p) => ({ ...p, productName: offer.name, totalVisits: offer.passVisits, validDays: offer.passValidDays })),
        );
      }
      return row;
    });

    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "SALE_RECORDED",
      subject: `#${created.number}`,
      meta: { total: sale.totals.total, currency: sale.totals.currency, lines: sale.lines.length },
    });
    // События автоматизации (CO) — **после коммита**: откатившаяся продажа факта не
    // оставляет, а оповещение о том, чего не было, хуже молчания.
    const point = warehouse?.pointId
      ? await prisma.companyPoint.findUnique({ where: { id: warehouse.pointId }, select: { name: true } })
      : null;
    await emitCompanyEvent({
      companyId,
      kind: "SALE_RECORDED",
      subject: `#${created.number}`,
      actorUserId: userId,
      data: {
        number: created.number,
        total: sale.totals.total,
        currency: sale.totals.currency,
        payment: sale.payment,
        cashbackTotal: sale.totals.cashbackTotal,
        pointId: warehouse?.pointId ?? null,
        pointName: point?.name ?? null,
        warehouseId: warehouse?.id ?? null,
        lines: sale.lines.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty })),
      },
    });
    await emitStockEvents({ companyId, actorUserId: userId, applied, movement: "ISSUE" });

    // Письма — **после коммита**: откатившаяся продажа не должна рассылать коды к
    // абонементам, которых нет. Сбой письма продажу не роняет: код виден продавцу в
    // кабинете, и он назовёт его голосом (приём `ensureCase` AN).
    if (issuedPasses.length > 0) {
      const email = input.passEmail?.trim() || null;
      let emailed = false;
      if (email) {
        const locale2 = pickLocale(locale);
        for (const pass of issuedPasses) {
          const terms = [
            pass.totalVisits === null
              ? await rawMessage(locale2, "notify.passes.terms.unlimited", {})
              : await rawMessage(locale2, "notify.passes.terms.visits", { count: String(pass.totalVisits) }),
            ...(pass.validDays === null
              ? []
              : [await rawMessage(locale2, "notify.passes.terms.days", { count: String(pass.validDays) })]),
          ].join(" · ");
          const sent = await notifyPassIssued({
            email,
            locale,
            code: pass.code,
            companyName: gate!.displayName ?? "",
            productName: pass.productName,
            terms,
            activationExpiresAt: activationExpiry(),
          });
          emailed = emailed || sent.ok;
        }
      }
      await logCompanyAction({
        companyId,
        actorUserId: userId,
        action: "PASS_ISSUED",
        subject: `#${created.number}`,
        meta: { count: issuedPasses.length, emailed, numbers: issuedPasses.map((p) => p.number) },
      });
      revalidatePath(`/[locale]/cabinet/companies/${companyId}/passes`, "page");
    }
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/sales`, "page");
    for (const l of sale.lines) {
      const offer = offers.find((o) => o.productId === l.productId);
      if (offer) revalidatePath(`/[locale]/product/${offer.slug}`, "page");
    }
    return {
      ok: true as const,
      id: created.id,
      number: created.number,
      url: receiptUrl(locale, token),
      // Коды показываются **один раз**, здесь: дальше в базе только их хеш.
      passCodes: issuedPasses.map((p) => ({ number: p.number, code: p.code, name: p.productName })),
    };
  } catch (err) {
    if (err instanceof NegativeBalance) return fail("insufficient_stock");
    throw err;
  }
}

/**
 * Отмена чека — встречный приход, а сам чек остаётся со статусом `CANCELLED`: он
 * неизменяем, и покупатель держит его копию. Условие по прежнему статусу внутри
 * транзакции: два одновременных нажатия не вернут товар дважды.
 */
export async function cancelSale(companyId: string, saleId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, companyId },
    select: {
      id: true,
      number: true,
      status: true,
      warehouseId: true,
      pointId: true,
      movements: {
        where: { status: "DONE", kind: "ISSUE" },
        select: { id: true, productId: true, qty: true, lotId: true },
      },
    },
  });
  if (!sale) return fail("not_found");
  if (!pointScopeAllows(gate!.pointScope, sale.pointId)) return fail("forbidden");

  const note = (reason ?? "").trim();
  const allowed = cancelAllowed({ status: sale.status, reason: note });
  if (!allowed.ok) return fail(allowed.reason);

  const applied = await prisma.$transaction(async (tx) => {
    const claimed = await tx.sale.updateMany({
      where: { id: sale.id, status: "COMPLETED" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: note, cancelledById: userId },
    });
    if (claimed.count === 0) return false;
    for (const m of sale.movements) {
      if (!sale.warehouseId) continue;
      await tx.stockMovement.create({
        data: {
          companyId,
          productId: m.productId,
          kind: "RECEIPT",
          status: "DONE",
          toWarehouseId: sale.warehouseId,
          qty: m.qty,
          // Возврат идёт **в ту же партию**, из которой ушёл: иначе отменённая продажа
          // возвращала бы товар без партии, и остаток разошёлся бы с партиями.
          lotId: m.lotId,
          note,
          reverseOfId: m.id,
          saleId: sale.id,
          createdById: userId,
        },
      });
      await applyDeltas(
        tx,
        m.productId,
        [{ warehouseId: sale.warehouseId, delta: Number(m.qty), lotId: m.lotId }],
        "RECEIPT",
      );
    }
    // Отмена чека отзывает доступы к видеокурсам этой продажи (слайс EC): продажа
    // отменена — значит обещание снято. Выданное рукой не трогаем: оно не от этого чека.
    await revokeCourseAccessForSaleTx(tx, sale.id, note);
    return true;
  });
  if (!applied) return fail("already_cancelled");

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "SALE_CANCELLED",
    subject: `#${sale.number}`,
    meta: { reason: note },
  });
  // Возврат товара порога не пересекает (остаток растёт), поэтому событий остатка тут
  // нет — только сам факт отмены.
  const total = await prisma.sale.findUnique({
    where: { id: sale.id },
    select: { total: true, currency: true },
  });
  await emitCompanyEvent({
    companyId,
    kind: "SALE_CANCELLED",
    subject: `#${sale.number}`,
    actorUserId: userId,
    data: {
      number: sale.number,
      total: total ? Number(total.total) : undefined,
      currency: total?.currency,
      pointId: sale.pointId,
      warehouseId: sale.warehouseId,
      reason: note,
    },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/sales`, "page");
  return { ok: true as const };
}

/**
 * Покупатель привязывает чек к своему кабинету сам, перейдя по ссылке. Гонку двух
 * переходов снимает условный `updateMany` по `buyerUserId: null`: чек достаётся первому,
 * а не последнему.
 */
export async function claimReceipt(token: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const hash = hashReceiptToken(token);
  const sale = await prisma.sale.findUnique({
    where: { receiptTokenHash: hash },
    select: {
      id: true,
      buyerUserId: true,
      receiptExpiresAt: true,
      company: { select: { status: true, suspendedAt: true, deletedAt: true } },
    },
  });
  if (!sale) return fail("not_found");
  if (sale.buyerUserId) return fail(sale.buyerUserId === userId ? "already_yours" : "already_claimed");

  const can = canClaimReceipt({
    status: sale.company.status,
    suspendedAt: sale.company.suspendedAt,
    deletedAt: sale.company.deletedAt,
    expiresAt: sale.receiptExpiresAt,
    now: new Date(),
  });
  if (!can.ok) return fail(can.reason);

  const claimed = await prisma.sale.updateMany({
    where: { id: sale.id, buyerUserId: null },
    data: { buyerUserId: userId, buyerClaimedAt: new Date() },
  });
  if (claimed.count === 0) return fail("already_claimed");

  // Привязка чека — единственный миг, когда покупатель называет себя, поэтому именно она
  // открывает доступ к купленным видеокурсам (слайс EC). Второго кода активации, как у
  // абонемента DJ, курсу не нужно: чек уже предъявитель с QR и уже умеет привязку.
  const courses = await grantCourseAccessForSaleTx(prisma, sale.id, userId).catch((e) => {
    // Сбой выдачи привязку не роняет: чек уже привязан, а доступ подберёт повторный
    // заход — выдача идемпотентна (приём `ensureCase` в AN).
    console.error("course_grant_on_claim_failed", e);
    return [];
  });
  if (courses.length > 0) revalidatePath("/[locale]/cabinet/courses", "page");
  revalidatePath("/[locale]/cabinet/receipts", "page");
  return { ok: true as const, id: sale.id, courses: courses.length };
}

/**
 * Показать QR снова. Токена в базе нет — только sha256, — поэтому «снова» значит
 * **новую ссылку**: прежняя гаснет, и это честнее, чем хранить предъявитель открытым
 * (чек — это состав покупки, то есть персональные данные). Пока чек не привязан к
 * кабинету, терять нечего; привязанный лежит у покупателя сам, и ссылка ему не нужна.
 *
 * Строки журнала у этого действия нет: сам чек оно не меняет, а продавец показывает
 * покупателю его же покупку.
 */
export async function reissueReceiptLink(companyId: string, saleId: string, locale: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, companyId },
    select: { id: true, pointId: true, buyerUserId: true },
  });
  if (!sale) return fail("not_found");
  if (!pointScopeAllows(gate!.pointScope, sale.pointId)) return fail("forbidden");
  if (sale.buyerUserId) return fail("already_claimed");

  const token = generateReceiptToken();
  await prisma.sale.update({
    where: { id: sale.id },
    data: { receiptTokenHash: hashReceiptToken(token), receiptExpiresAt: receiptExpiry() },
  });
  return { ok: true as const, url: receiptUrl(locale, token) };
}
