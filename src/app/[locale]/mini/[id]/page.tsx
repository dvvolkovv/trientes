import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { hasQueueAccess } from "@/lib/authz/guard";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CARD_PANEL, CARD_ACTION } from "@/lib/company-card-ui";
import { readMini } from "@/lib/mini/read";
import { MiniWriteButton } from "@/components/mini/write-seller";
import { MiniReportTools } from "@/components/mini/report-tools";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Страница мини-паспорта глазами покупателя (ТЗ 20.4).
 *
 * Поиску страница не отдаётся (`index: false`) — по той же причине, что карточка
 * специалиста в DB: объявление живёт две недели, регистрация открытая, а текст
 * свободный. Находят объявление навигатором и разговором, а не выдачей.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const row = await readMini(id);
  return { title: row ? row.title : "Trientes", robots: { index: false, follow: false } };
}

export default async function MiniPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const row = await readMini(id);
  if (!row) notFound();

  const session = await auth();
  const viewerId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const mine = viewerId !== null && viewerId === row.author.id;
  // Снятое надзором объявление видит автор (он должен понять, почему оно исчезло) и
  // модератор; остальным его нет (приём скрытого отзыва DM).
  const canModerate = await hasQueueAccess("products", "APPROVE");
  if (row.state !== "LIVE" && !mine && !canModerate) notFound();

  const thread =
    viewerId && !mine
      ? await prisma.specialistThread.findUnique({
          where: {
            specialistUserId_customerUserId: {
              specialistUserId: row.author.id,
              customerUserId: viewerId,
            },
          },
          select: { id: true },
        })
      : null;

  const price =
    row.price !== null
      ? `${row.price.toLocaleString(intlLocale(locale), { maximumFractionDigits: 2 })} ${row.currency}`
      : null;

  return (
    <main className={`${ADMIN_COLUMN} py-8 md:py-12`}>
      {row.state !== "LIVE" && (
        <div className={`${CARD_PANEL} mb-4`}>
          <div className="text-[13px] font-semibold">{t(`cabinetMini.state.${row.state}`)}</div>
          {row.suspendReason && (
            <p className="mt-1 text-[12.5px] text-muted">
              {t("cabinetMini.suspendedReason", { reason: row.suspendReason })}
            </p>
          )}
        </div>
      )}

      <header className="mb-4">
        <div className="num mb-2 text-[11px] uppercase tracking-[0.3em] text-muted">
          {t("mini.kicker")}
        </div>
        <h1 className="text-[26px] font-bold tracking-[-0.03em] sm:text-[34px] [overflow-wrap:anywhere]">
          {row.title}
        </h1>
        <p className="mt-2 text-[13px] text-muted">
          {t(`products.category.${row.categoryKey}`)}
          {row.quantity !== null
            ? ` · ${t("mini.quantity", {
                qty: row.quantity.toLocaleString(intlLocale(locale), { maximumFractionDigits: 3 }),
                unit: t(`offers.units.${row.unit}`),
              })}`
            : ""}
        </p>
      </header>

      {row.photos.length > 0 && (
        <div className="mb-4 flex snap-x gap-2 overflow-x-auto">
          {row.photos.map((url) => (
            // Свой файл, отдаёт nginx — обычный <img>, как во всех медиа проекта.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={url}
              src={url}
              alt=""
              className="h-56 w-auto shrink-0 snap-start rounded-[16px] border border-hairline object-cover"
            />
          ))}
        </div>
      )}

      {row.videoUrl && (
        <video
          src={row.videoUrl}
          controls
          playsInline
          className="mb-4 w-full rounded-[16px] border border-hairline"
        />
      )}

      <section className={`${CARD_PANEL} mb-4`}>
        <div className="text-[20px] font-bold">
          {price ?? t("mini.negotiable")}
          {price && row.unit ? (
            <span className="ms-1 text-[13px] font-semibold text-muted">
              / {t(`offers.units.${row.unit}`)}
            </span>
          ) : null}
        </div>
        {/* Платежа по позиции у нас нет ни одного, поэтому «купить» тут не кнопка, а
            честная строка: оплата и передача идут напрямую с продавцом (§ 2.8 спеки). */}
        <p className="mt-2 text-[12.5px] text-muted">{t("mini.payHint")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {row.handover.map((h) => (
            <span
              key={h}
              className="rounded-full border border-hairline px-3 py-1 text-[12.5px] font-semibold"
            >
              {t(`cabinetMini.handover.${h}`)}
            </span>
          ))}
        </div>
      </section>

      {row.description && (
        <section className={`${CARD_PANEL} mb-4`}>
          <h2 className="mb-2 text-[16px] font-bold">{t("mini.about")}</h2>
          <p className="whitespace-pre-line text-[14px] leading-relaxed">{row.description}</p>
        </section>
      )}

      <section className={`${CARD_PANEL} mb-4`}>
        <h2 className="mb-2 text-[16px] font-bold">{t("mini.where")}</h2>
        <p className="text-[13px]">
          {row.zoneLabel
            ? t("mini.zoneWithLabel", { km: row.radiusKm, label: row.zoneLabel })
            : t("mini.zone", { km: row.radiusKm })}
        </p>
        <p className="mt-1 text-[12.5px] text-muted">{t("mini.zoneHint")}</p>
        {row.zoneLat !== null && row.zoneLon !== null && (
          <Link href={`/${locale}/crypto-map?mini=${row.id}`} className={`${CARD_ACTION} mt-3`}>
            {t("mini.openMap")}
          </Link>
        )}
      </section>

      <section className={`${CARD_PANEL} mb-4`}>
        <h2 className="mb-2 text-[16px] font-bold">{t("mini.seller")}</h2>
        <div className="flex items-center gap-3">
          {row.author.avatarUrl ? (
            // Снимок бывает и с чужого хоста (Google, GitHub) — обычный <img>.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={row.author.avatarUrl}
              alt=""
              className="h-12 w-12 rounded-full border border-hairline object-cover"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-hairline bg-card-alt text-[18px] font-bold text-muted">
              {(row.author.displayName || row.author.username).trim()[0]?.toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <div className="font-semibold [overflow-wrap:anywhere]">{row.author.displayName}</div>
            <div className="num text-[12.5px] text-muted">@{row.author.username}</div>
          </div>
        </div>
        {/* Рейтинга и отзывов у частного продавца нет: продаж через платформу не проходит
            ни одной, и «0,0 ★» объявляло бы измерение, которого не было (решение BD). */}
        <p className="mt-2 text-[12px] text-muted">{t("mini.noRating")}</p>
        <p className="num mt-1 text-[12px] text-muted">{t("mini.trientesId", { id: row.trientesId })}</p>
        {!mine && row.state === "LIVE" && (
          <div className="mt-3">
            <MiniWriteButton
              locale={locale}
              miniId={row.id}
              signedIn={viewerId !== null}
              threadId={thread?.id ?? null}
            />
          </div>
        )}
        {mine && (
          <Link href={`/${locale}/cabinet/mini/${row.id}`} className={`${CARD_ACTION} mt-3`}>
            {t("mini.edit")}
          </Link>
        )}
      </section>

      {!mine && (
        <section className={CARD_PANEL}>
          <h2 className="mb-2 text-[16px] font-bold">{t("mini.report.title")}</h2>
          <MiniReportTools
            miniId={row.id}
            signedIn={viewerId !== null}
            canModerate={canModerate}
            suspended={row.suspendedAt !== null}
          />
        </section>
      )}
    </main>
  );
}
