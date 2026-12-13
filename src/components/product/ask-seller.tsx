import { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { MessageStoreButton } from "@/components/customer-messages/message-store-button";

/**
 * Ящик «Спросить продавца» карточки покупателя (слайс FY).
 *
 * Дверь та же, что на витрине предприятия и у записи на занятие, — нитка «покупатель ↔
 * магазин» (BQ). Второй модели переписки не заводим (разборы BP, BQ, DB, DN, ED, FF),
 * поэтому компонент только находит, есть ли уже начатый разговор, и отдаёт ту же кнопку.
 *
 * Сессию читает сам: страница покупателя её не знает, а тащить признак «вошёл ли» через
 * полдюжины пропсов ради одной кнопки — лишняя связь (тот же приём, что в `/ad/[id]`).
 */
export async function AskSeller({ companyId, locale }: { companyId: string; locale: string }) {
  const [t, session] = await Promise.all([getTranslations("products"), auth()]);
  const viewerId = session?.user?.id ?? null;
  const [thread, membership] = viewerId
    ? await Promise.all([
        prisma.customerThread.findUnique({
          where: { companyId_customerUserId: { companyId, customerUserId: viewerId } },
          select: { id: true },
        }),
        prisma.companyMember.findUnique({
          where: { companyId_userId: { companyId, userId: viewerId } },
          select: { userId: true },
        }),
      ])
    : [null, null];

  // Свой же магазин: сотрудник отвечает изнутри, и кнопка ему не показывается вовсе
  // (правило BQ) — тогда ящик говорит это словами, а не стоит пустым.
  if (membership) return <p className="text-[13px] text-muted">{t("ask.member")}</p>;

  return (
    <div>
      <p className="mb-3 text-[13px] text-muted">{t("ask.note")}</p>
      <MessageStoreButton
        companyId={companyId}
        locale={locale}
        signedIn={Boolean(viewerId)}
        threadId={thread?.id ?? null}
        isMember={false}
        primary={false}
        label={t("ask.button")}
      />
    </div>
  );
}
