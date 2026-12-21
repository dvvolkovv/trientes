/**
 * Выпуск абонемента (слайс DJ) — одна дверь для двух путей: продажи в кассе (CK) и руки
 * продавца в кабинете. У номера и у кода один автор, иначе два пути разошлись бы в первую
 * же минуту (правило BI «у остатка один автор»).
 *
 * Выпуск идёт **внутри транзакции** вызывающего: кассе нужно, чтобы абонемент и чек
 * появились вместе — «деньги попали» и «абонемент выпущен» это один факт, и половина
 * его хуже, чем ни одной.
 */
import type { Prisma } from "@prisma/client";
import {
  activationPrefix,
  generateActivationCode,
  hashActivationCode,
  hashPassToken,
  passTokenFor,
} from "@/lib/passes/code";
import { activationExpiry } from "@/lib/passes/rules";

export type IssueTerms = {
  companyId: string;
  productId: string;
  offerId: string | null;
  totalVisits: number | null;
  validDays: number | null;
  appliesToProductId: string | null;
  issuedToName: string | null;
  issuedToEmail: string | null;
  saleId: string | null;
  issuedById: string | null;
};

export type IssuedPass = {
  id: string;
  number: number;
  /** Код показывается **один раз** — продавцу на экране и покупателю письмом. */
  code: string;
  token: string;
};

type Tx = Prisma.TransactionClient;

/**
 * Выпустить `count` абонементов. Номера сквозные по предприятию: счётчик растёт
 * `increment`-ом внутри транзакции, поэтому два кассира номера не повторят (приём
 * `saleSeq` в CK).
 */
export async function issuePassesTx(
  tx: Tx,
  terms: IssueTerms,
  count: number,
  now: Date = new Date(),
): Promise<IssuedPass[]> {
  const company = await tx.company.update({
    where: { id: terms.companyId },
    data: { passSeq: { increment: count } },
    select: { passSeq: true },
  });
  const firstNumber = company.passSeq - count + 1;

  const out: IssuedPass[] = [];
  for (let i = 0; i < count; i++) {
    const code = generateActivationCode();
    const created = await tx.pass.create({
      data: {
        companyId: terms.companyId,
        number: firstNumber + i,
        productId: terms.productId,
        offerId: terms.offerId,
        totalVisits: terms.totalVisits,
        validDays: terms.validDays,
        appliesToProductId: terms.appliesToProductId,
        activationHash: hashActivationCode(code),
        activationPrefix: activationPrefix(code),
        activationExpiresAt: activationExpiry(now),
        issuedToName: terms.issuedToName,
        // Адрес письма храним: по нему продавец узнаёт, куда ушёл код, и может повторить
        // отправку. Нового кода это не отменяет — повтор выдаёт новый (прецедент сброса).
        issuedToEmail: terms.issuedToEmail,
        // Заглушка: настоящий хеш считается от выданного номера записи, который до
        // вставки неизвестен. Колонка уникальна, поэтому заглушка тоже уникальна.
        tokenHash: `pending:${hashActivationCode(code)}`,
        saleId: terms.saleId,
        issuedById: terms.issuedById,
      },
      select: { id: true, number: true },
    });
    const token = passTokenFor(created.id, 1);
    await tx.pass.update({ where: { id: created.id }, data: { tokenHash: hashPassToken(token) } });
    out.push({ id: created.id, number: created.number, code, token });
  }
  return out;
}
