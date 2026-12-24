/**
 * Номер ссылки один на всю платформу (В-7, письмо координатора DEX 24.12.2026).
 *
 * Деньги по кнопке в любом случае уходят на кошелёк магазина, поэтому вред не в
 * получателе платежа, а в том, что чужая карточка выдаёт магазин за свой. Отсюда
 * правило: у номера `pl_…` один владелец кнопки — одно предприятие **или** одна личная
 * учётная запись, и даже личная ссылка владельца предприятия на тот же номер — второй
 * владелец.
 *
 * Внутри своей таблицы номер держит уникальный индекс (`linkId @unique`), а между
 * таблицами — этот запрос: двух таблиц один индекс не держит. Ждущая смена другого
 * предприятия номер тоже занимает — иначе через сутки она упёрлась бы в чужую ссылку.
 *
 * Ответ — да или нет: к какой учётке номер подключён, отказ **не** называет.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Кто спрашивает: свою же строку занятостью не считаем. */
export type LinkOwner = { kind: "company"; companyId: string } | { kind: "personal"; userId: string };

export async function linkTakenElsewhere(linkId: string, owner: LinkOwner): Promise<boolean> {
  const notCompany = owner.kind === "company" ? { companyId: { not: owner.companyId } } : {};
  const notUser = owner.kind === "personal" ? { userId: { not: owner.userId } } : {};
  const [company, pending, personal] = await Promise.all([
    prisma.companyPayLink.count({ where: { linkId, ...notCompany } }),
    prisma.companyPayLinkPending.count({ where: { linkId, ...notCompany } }),
    prisma.personalPayLink.count({ where: { linkId, ...notUser } }),
  ]);
  return company + pending + personal > 0;
}

/**
 * Гонку двух одновременных подключений одного номера проигрывает уникальный индекс, а не
 * чтение выше: запись, упавшая на нём, — это тот же отказ `link_taken`.
 */
export function isLinkTakenError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}
