/**
 * Списание с сертификата и его возврат — одна дверь на кассу и на отмену чека (слайс IU,
 * правило BI). Обе живут **внутри транзакции** вызывающего: чек без списания оплатил бы
 * покупку из воздуха, списание без чека увело бы деньги владельца.
 */
import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

/** Сертификат изменился между проверкой и записью — касса отказывает словами. */
export class CertificateChanged extends Error {
  constructor() {
    super("certificate_changed");
  }
}

/**
 * Списать `amount`. Условный `updateMany` — настоящий охранник: два кассира одним кодом
 * в одну секунду не спишут остаток дважды, а сертификат, отменённый или истёкший после
 * проверки, не спишется вовсе.
 */
export async function redeemCertificateTx(
  tx: Tx,
  input: { certificateId: string; saleId: string; amount: number; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  const amount = new Prisma.Decimal(input.amount);
  const taken = await tx.giftCertificate.updateMany({
    where: {
      id: input.certificateId,
      status: "ACTIVE",
      expiresAt: { gt: now },
      balance: { gte: amount },
    },
    data: { balance: { decrement: amount } },
  });
  if (taken.count === 0) throw new CertificateChanged();
  await tx.giftCertificateRedemption.create({
    data: { certificateId: input.certificateId, saleId: input.saleId, amount },
  });
}

/**
 * Отмена чека возвращает списанное на сертификат. Срок при этом не проверяем: вернуть
 * владельцу его же деньги честно и после срока — отказ значил бы, что отмена чека
 * съела сумму сертификата.
 */
export async function reverseCertificateRedemptionTx(tx: Tx, saleId: string): Promise<boolean> {
  const row = await tx.giftCertificateRedemption.findUnique({
    where: { saleId },
    select: { id: true, certificateId: true, amount: true, reversedAt: true },
  });
  if (!row || row.reversedAt) return false;
  const claimed = await tx.giftCertificateRedemption.updateMany({
    where: { id: row.id, reversedAt: null },
    data: { reversedAt: new Date() },
  });
  if (claimed.count === 0) return false;
  await tx.giftCertificate.update({
    where: { id: row.certificateId },
    data: { balance: { increment: row.amount } },
  });
  return true;
}
