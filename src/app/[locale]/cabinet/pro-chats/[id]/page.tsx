import { notFound } from "next/navigation";
import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readProThread } from "@/lib/specialists/threads";
import { ProThreadView } from "@/components/specialist/pro-thread-view";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";

export const dynamic = "force-dynamic";

export default async function ProThreadPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, `/cabinet/pro-chats/${id}`);
  const t = await getTranslations();
  const view = await readProThread(id, user.id);
  // Третьей стороны у нитки нет: незваный получает 404, а не пустой экран.
  if (!view) notFound();

  // Пометку «прочитано» ставит сам лист в браузере (как нитка покупателя в BQ):
  // запись в базу во время отрисовки страницы — это запись на пути посетителя,
  // и она ещё и кэшируется не так, как ожидает человек.
  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("proChats.title")}
      title={view.otherName || view.otherUsername}
      backLabel={t("proChats.back")}
      backHref={`/${locale}/cabinet/pro-chats`}
    >
      {view.otherIsSpecialist && view.otherUsername && (
        <Link href={`/${locale}/pro/${view.otherUsername}`} className={`${CARD_ACTION} mb-3`}>
          <CardIcon name="user" />
          {t("proChats.openCard")}
        </Link>
      )}
      <ProThreadView
        locale={locale}
        threadId={view.id}
        side={view.side}
        blocked={view.blocked}
        blockedBySide={view.blockedBySide}
        blockReason={view.blockReason}
        rows={view.messages.map((m) => ({
          id: m.id,
          side: m.side,
          body: m.body,
          deleted: m.deleted,
          createdAt: m.createdAt.toISOString(),
          mine: m.mine,
          orderId: m.orderId,
          orderEvent: m.orderEvent,
          orderNumber: m.orderNumber,
          slot: m.slot
            ? { name: m.slot.name, startsAt: m.slot.startsAt.toISOString(), timezone: m.slot.timezone }
            : null,
          attachments: m.attachments,
          geo: m.geo,
        }))}
      />
    </CabinetSectionShell>
  );
}
