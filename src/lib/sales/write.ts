/**
 * Запись чека — ядро, вынесенное из действия кассы (слайс FZ).
 *
 * До слайса чек рождало только нажатие кассира (`recordSale`, CK). Оплата записи на
 * занятие рождает его **без человека** — от подтверждения службы оплаты, — и вторая
 * реализация той же записи разошлась бы с первой в первый же день: номер, налог, кэшбэк,
 * движения с полки, абонементы, журнал и события. У чека один автор (правило BI;
 * прецеденты `applyDeltas` BI, `applyFields` EE, `offer-write` EN).
 *
 * Правила сюда **не переезжают**: что продаётся, по какой цене и с каким налогом, решает
 * тот же `validateSale`. Здесь только запись и то, что обязано случиться в её транзакции.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readCurrentTerms } from "@/lib/terms/read";
import { logCompanyAction } from "@/lib/company-team/journal";
import { applyDeltas, type AppliedDelta } from "@/lib/warehouse/apply";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { emitStockEvents } from "@/lib/automation/stock-emit";
import { issuePassesTx } from "@/lib/passes/issue";
import { MAX_PASSES_PER_SALE_LINE } from "@/lib/passes/rules";
import { hashReceiptToken, receiptExpiry } from "@/lib/sales/token";
import { stockDeltas, type SaleValue } from "@/lib/sales/rules";
import type { TillProduct } from "@/lib/sales/read";

type Tx = Prisma.TransactionClient;

export type IssuedPassRow = {
  id: string;
  number: number;
  code: string;
  productName: string;
  totalVisits: number | null;
  validDays: number | null;
};

export type WriteSaleInput = {
  companyId: string;
  /** Полка, с которой уходит товар. У чека из одних услуг её нет вовсе (правило CK). */
  warehouse: { id: string; pointId: string | null } | null;
  /** Уже проверенная продажа: разбор делает `validateSale`, а не это ядро. */
  sale: SaleValue;
  /** Те же строки предложений, по которым считалась продажа: из них берутся абонементы. */
  offers: readonly TillProduct[];
  /** Кто пробил. `null` — чек родила служба оплаты, а не человек (приём CO). */
  actorUserId: string | null;
  /** Ссылка-предъявитель на копию покупателю (CK). */
  receiptToken: string;
  payNote?: string | null;
  /**
   * Счёт службы оплаты, подтвердившей платёж (слайс FZ). Непусто — чек говорит это
   * своими словами, а не «монету и курс назвал продавец»: платёж наблюдала служба.
   */
  serviceInvoice?: string | null;
  note?: string | null;
  passName?: string | null;
  passEmail?: string | null;
  /**
   * Покупатель, известный **сразу**: онлайн-оплату делает вошедший человек, и просить
   * его потом «привязать чек» незачем (решение 8 спеки FZ). У кассы покупатель
   * неизвестен — он привязывает чек сам по ссылке.
   */
  buyerUserId?: string | null;
  /** Что ещё обязано случиться в той же транзакции: штамп оплаты записи, например. */
  inTransaction?: (tx: Tx, saleId: string) => Promise<void>;
};

export type WriteSaleResult = {
  id: string;
  number: number;
  issuedPasses: IssuedPassRow[];
  applied: AppliedDelta[];
};

/**
 * Записать чек: строки, движения с полки и номер — одной транзакцией. Чек без движений
 * оставил бы склад врать, движения без чека были бы необъяснимы, а номер, выданный вне
 * транзакции, повторился бы у двух кассиров.
 */
export async function writeSale(input: WriteSaleInput): Promise<WriteSaleResult> {
  const { companyId, warehouse, sale, offers, actorUserId } = input;
  const deltas = stockDeltas(sale.lines);
  const applied: AppliedDelta[] = [];
  const issuedPasses: IssuedPassRow[] = [];

  // Режим и номер плательщика — снимок дня продажи: завтра продавец снимется с учёта, а
  // чек останется прежним (слайс DR).
  const taxOwner = await prisma.company.findUnique({
    where: { id: companyId },
    select: { taxRegime: true, taxNumber: true },
  });

  // Версия правил продажи — тоже снимок дня продажи (слайс HC, ТЗ пункт 4: «старые
  // покупки живут по своей версии»). Правил нет — номера нет: чек не обязан ссылаться
  // на документ, которого не существует.
  const terms = await readCurrentTerms(companyId);

  // Себестоимость партии — снимок дня продажи (слайс HI): завтра продавец поправит её, а
  // чек обязан остаться прежним. Читается здесь, а не в кассе: кассир себестоимости не
  // вводит и не видит, её называет приход (правило BI «у числа один автор»).
  const lotIds = [...new Set(sale.lines.map((l) => l.lotId).filter((x): x is string => Boolean(x)))];
  const lotCosts = new Map<string, { unitCost: number | null; costCurrency: string | null }>();
  if (lotIds.length > 0) {
    const lots = await prisma.productLot.findMany({
      where: { id: { in: lotIds } },
      select: { id: true, unitCost: true, costCurrency: true },
    });
    for (const l of lots) {
      lotCosts.set(l.id, {
        unitCost: l.unitCost === null ? null : Number(l.unitCost),
        costCurrency: l.costCurrency,
      });
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    // Номер — `increment` по строке предприятия: строка блокируется, два кассира номера
    // не повторят.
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
        termsVersion: terms?.version ?? null,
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
        serviceInvoice: input.serviceInvoice?.trim() || null,
        note: input.note?.trim() || null,
        receiptTokenHash: hashReceiptToken(input.receiptToken),
        receiptExpiresAt: receiptExpiry(),
        buyerUserId: input.buyerUserId ?? null,
        buyerClaimedAt: input.buyerUserId ? new Date() : null,
        createdById: actorUserId,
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
            // Снимок себестоимости: партию могут поправить, а строка чека неизменяема.
            unitCost:
              l.lotId && lotCosts.get(l.lotId)?.unitCost !== null && lotCosts.get(l.lotId)?.unitCost !== undefined
                ? new Prisma.Decimal(lotCosts.get(l.lotId)!.unitCost!)
                : null,
            costCurrency: l.lotId ? (lotCosts.get(l.lotId)?.costCurrency ?? null) : null,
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
          createdById: actorUserId,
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
        ...(
          await issuePassesTx(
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
              issuedById: actorUserId,
            },
            count,
          )
        ).map((p) => ({
          ...p,
          productName: offer.name,
          totalVisits: offer.passVisits,
          validDays: offer.passValidDays,
        })),
      );
    }

    // Остальное, что обязано случиться вместе с чеком: штамп оплаты записи на занятие.
    // Половина факта — чек без штампа или штамп без чека — хуже, чем ни одной.
    if (input.inTransaction) await input.inTransaction(tx, row.id);
    return row;
  });

  await logCompanyAction({
    companyId,
    actorUserId,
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
    actorUserId,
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
  await emitStockEvents({ companyId, actorUserId, applied, movement: "ISSUE" });

  // Рекомендация, приведшая покупателя (слайс GI). Покупатель известен **не всегда**: у
  // кассы он называет себя сам, привязывая чек, — и тогда рекомендацию засчитывает та же
  // дверь привязки. Сбой учёта чек не роняет (приём `ensureCase` в AN).
  if (input.buyerUserId) {
    try {
      const { attachReferralPurchase } = await import("@/lib/referrals/attach");
      await attachReferralPurchase({
        buyerUserId: input.buyerUserId,
        companyId,
        kind: "SALE",
        purchaseId: created.id,
        items: sale.lines.map((l) => ({
          // Сумма строки — то, за что заплатили: количество на цену. Своего поля «итог
          // строки» у чека нет, и второе число рядом с этими двумя разошлось бы с ними.
          productId: l.productId,
          amount: Math.round(l.qty * l.price * 100) / 100,
          currency: sale.totals.currency,
        })),
      });
    } catch (e) {
      console.error("referral_attach_on_sale_failed", created.id, e);
    }
  }

  return { id: created.id, number: created.number, issuedPasses, applied };
}
