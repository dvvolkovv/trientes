"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NegativeBalance, applyDeltas } from "@/lib/warehouse/apply";
import { readTillProducts } from "@/lib/sales/read";
import { writeSale } from "@/lib/sales/write";
import { cancelSaleCore } from "@/lib/sales/cancel";
import {
  canClaimReceipt,
  saleRightsFor,
  stockDeltas,
  validateSale,
  type SaleLineInput,
} from "@/lib/sales/rules";
import { generateReceiptToken, hashReceiptToken, receiptExpiry, receiptUrl } from "@/lib/sales/token";
import { grantCourseAccessForSaleTx } from "@/lib/courses/access";
import { notifyPassIssued } from "@/lib/passes/notify";
import { activationExpiry } from "@/lib/passes/rules";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { findCompanyCertificateByCode } from "@/lib/certificates/read";
import { redeemPlan } from "@/lib/certificates/rules";
import { CertificateChanged, redeemCertificateTx } from "@/lib/certificates/redeem";
import { normalizeCertificateCode } from "@/lib/certificates/code";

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
  /**
   * Код подарочного сертификата (слайс IU): гасит чек целиком или частью, остаток
   * доплачивается выбранным способом.
   */
  certificateCode?: string | null;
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

  // Подарочный сертификат (слайс IU): сколько спишется, считает то же правило, что
  // проверка кассы, а решает условное списание внутри транзакции чека.
  let certificate: { id: string; number: number; amount: number } | null = null;
  const certCode = input.certificateCode?.trim() || "";
  if (certCode) {
    if (!normalizeCertificateCode(certCode)) return fail("certificate_code_invalid");
    const cert = await findCompanyCertificateByCode(companyId, certCode);
    const plan = redeemPlan(cert, { total: sale.totals.total, currency: sale.totals.currency }, new Date());
    if (!plan.ok) return fail(plan.reason);
    if (plan.amount > 0) certificate = { id: cert!.id, number: cert!.number, amount: plan.amount };
    if (plan.rest === 0) {
      // Покрыл целиком — способ оплаты ставит сервер: выбранный кассиром способ тут
      // ничего не оплатил, и чек говорил бы неправду.
      sale.payment = "CERTIFICATE";
      sale.payCoin = null;
      sale.payRate = null;
      sale.payCoinAmount = null;
      sale.payAddress = null;
      sale.payTxHash = null;
    }
  }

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

  try {
    // Ядро записи — одно на кассу и на оплату записи занятия (слайс FZ): номер, налог,
    // движения с полки, абонементы, журнал и события. Вторая копия разошлась бы с первой.
    const { id, number, issuedPasses } = await writeSale({
      companyId,
      warehouse: warehouse ? { id: warehouse.id, pointId: warehouse.pointId } : null,
      sale,
      offers,
      actorUserId: userId,
      receiptToken: token,
      payNote: input.payNote,
      note: input.note,
      passName: input.passName,
      passEmail: input.passEmail,
      inTransaction: certificate
        ? (tx, saleId) => redeemCertificateTx(tx, { certificateId: certificate!.id, saleId, amount: certificate!.amount })
        : undefined,
    });
    const created = { id, number };
    if (certificate) {
      revalidatePath(`/[locale]/cabinet/companies/${companyId}/certificates`, "page");
      revalidatePath("/[locale]/cabinet/certificates", "page");
    }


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
    if (err instanceof CertificateChanged) return fail("certificate_changed");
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

  // Само действие отмены — одно на проект (`cancelSaleCore`, слайс HN): его же зовут
  // ответ продавца по заявке на возврат и решение спора платформой. Здесь остаётся то,
  // что принадлежит кассе: право, участок по точкам и обновление её страницы.
  const res = await cancelSaleCore({
    saleId,
    companyId,
    reason,
    actorUserId: userId,
    allowPoint: (pointId) => pointScopeAllows(gate!.pointScope, pointId),
  });
  if (!res.ok) return fail(res.reason);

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

  // Та же мысль у рекомендаций (слайс GI): привязка чека — единственный миг, когда
  // покупатель называет себя, и только теперь видно, привела ли его чья-то ссылка.
  try {
    const full = await prisma.sale.findUnique({
      where: { id: sale.id },
      select: {
        companyId: true,
        currency: true,
        status: true,
        lines: { select: { productId: true, qty: true, price: true } },
      },
    });
    // Отменённый чек покупкой не является: гасить нечего и засчитывать нечего.
    if (full && full.status === "COMPLETED") {
      const { attachReferralPurchase } = await import("@/lib/referrals/attach");
      await attachReferralPurchase({
        buyerUserId: userId,
        companyId: full.companyId,
        kind: "SALE",
        purchaseId: sale.id,
        items: full.lines.flatMap((l) =>
          l.productId
            ? [
                {
                  productId: l.productId,
                  amount: Math.round(Number(l.qty) * Number(l.price) * 100) / 100,
                  currency: full.currency,
                },
              ]
            : [],
        ),
      });
    }
  } catch (e) {
    console.error("referral_attach_on_claim_failed", sale.id, e);
  }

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
