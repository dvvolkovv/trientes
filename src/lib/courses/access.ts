/**
 * Выдача и отзыв доступа к видеокурсу (слайс EC).
 *
 * Два пути, один автор значения (правило BI): привязанный чек кассы и рука продавца.
 * Кода активации у курса нет намеренно — чек CK уже предъявитель с QR и уже умеет
 * привязку к кабинету, то есть миг, когда покупатель называет себя, в проекте уже есть.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { accessExpiry, isCourseKind } from "@/lib/courses/rules";

type Tx = Prisma.TransactionClient;

export type GrantedCourse = { productId: string; name: string };

/**
 * Открыть доступ ко всем курсам привязанного чека.
 *
 * Идемпотентно: повторная привязка того же чека (или подарок, выданный раньше рукой) не
 * плодит вторую строку — у доступа `@@unique(productId, userId)`, и прежние условия
 * остаются. Снимок срока и лимита берётся с **живого предложения** продавца на миг
 * выдачи: условия он меняет, а обещание выданному доступу остаётся (приём CK).
 */
export async function grantCourseAccessForSaleTx(
  tx: Tx,
  saleId: string,
  userId: string,
  now: Date = new Date(),
): Promise<GrantedCourse[]> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      companyId: true,
      status: true,
      lines: {
        where: { productId: { not: null } },
        select: { productId: true, name: true, product: { select: { kind: true, _count: { select: { lessons: true } } } } },
      },
    },
  });
  if (!sale || sale.status !== "COMPLETED") return [];

  const out: GrantedCourse[] = [];
  for (const line of sale.lines) {
    const productId = line.productId;
    if (!productId || !line.product) continue;
    if (!isCourseKind(line.product.kind) || line.product._count.lessons === 0) continue;

    const offer = await tx.productOffer.findUnique({
      where: { companyId_productId: { companyId: sale.companyId, productId } },
      select: { id: true, courseAccessDays: true, courseDeviceLimit: true },
    });
    const created = await tx.courseAccess.createMany({
      data: [
        {
          productId,
          userId,
          companyId: sale.companyId,
          source: "SALE",
          saleId: sale.id,
          offerId: offer?.id ?? null,
          expiresAt: accessExpiry(offer?.courseAccessDays ?? null, now),
          deviceLimit: offer?.courseDeviceLimit ?? null,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count > 0) out.push({ productId, name: line.name });
  }
  return out;
}

/**
 * Отмена чека доступ отзывает: продажа отменена — значит обещание снято (прецедент
 * возврата посещений абонемента при отмене записи DJ). Выданное рукой не трогаем: оно не
 * от этого чека.
 */
export async function revokeCourseAccessForSaleTx(tx: Tx, saleId: string, reason: string, now: Date = new Date()): Promise<number> {
  const res = await tx.courseAccess.updateMany({
    where: { saleId, source: "SALE", revokedAt: null },
    data: { revokedAt: now, revokedReason: reason },
  });
  return res.count;
}

/** Курсы чека — чтобы страница чека могла сказать, что доступ появится после привязки. */
export async function courseLinesOfSale(saleId: string): Promise<{ productId: string; name: string; slug: string }[]> {
  const lines = await prisma.saleLine.findMany({
    where: { saleId, productId: { not: null } },
    select: { productId: true, name: true, product: { select: { kind: true, slug: true, _count: { select: { lessons: true } } } } },
  });
  return lines
    .filter((l) => l.product && isCourseKind(l.product.kind) && l.product._count.lessons > 0)
    .map((l) => ({ productId: l.productId as string, name: l.name, slug: l.product!.slug }));
}
