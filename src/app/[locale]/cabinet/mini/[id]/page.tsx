import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { pickLocale, intlLocale } from "@/lib/locales";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import { readMini } from "@/lib/mini/read";
import { MiniForm } from "@/components/mini/mini-form";
import { MiniActions } from "@/components/mini/mini-actions";

export const dynamic = "force-dynamic";

/**
 * Своё объявление: та же форма мастера плюс действия над живой записью.
 *
 * Чужое отдаёт 404, а не «нет права»: иначе чужой заголовок светился бы в хлебных
 * крошках (правило DH о чужом черновике).
 */
export default async function EditMiniPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, `/cabinet/mini/${id}`);
  const t = await getTranslations();

  const row = await readMini(id);
  if (!row || row.author.id !== user.id) notFound();

  // Куда переносить (ТЗ 20.4): живые предприятия человека, где у него право на паспорта.
  // Права читаются из базы на каждом запросе (правило AS), а не из сеанса.
  const members = await prisma.companyMember.findMany({
    where: { userId: user.id, company: PUBLIC_COMPANY },
    select: {
      role: true,
      teamRole: { select: { permissions: true } },
      company: { select: { id: true, displayName: true, legalName: true } },
    },
  });
  const companies = members
    .filter((m) =>
      can(
        permissionsFor({
          role: m.role,
          rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
        }),
        "products",
        "EDIT",
      ),
    )
    .map((m) => ({
      id: m.company.id,
      name: m.company.displayName || m.company.legalName,
    }));

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={row.title}
      backLabel={t("cabinetMini.title")}
      backHref={`/${locale}/cabinet/mini`}
    >
      <div className={`${CARD_PANEL} mb-4`}>
        <div className="text-[13px] font-semibold">{t(`cabinetMini.state.${row.state}`)}</div>
        {row.state === "LIVE" && row.expiresAt && (
          <p className="mt-1 text-[12.5px] text-muted">
            {t("cabinetMini.until", { date: row.expiresAt.toLocaleDateString(intlLocale(locale)) })}
          </p>
        )}
        {row.state === "SUSPENDED" && row.suspendReason && (
          <p className="mt-1 text-[12.5px] text-muted">
            {t("cabinetMini.suspendedReason", { reason: row.suspendReason })}
          </p>
        )}
        {row.state === "MOVED" && row.movedToProductId && (
          <p className="mt-1 text-[12.5px]">
            <Link
              href={`/${locale}/products`}
              className="font-semibold underline hover:text-accent"
            >
              {t("cabinetMini.movedLink")}
            </Link>
          </p>
        )}
        {row.state === "LIVE" && (
          <p className="mt-1 text-[12.5px]">
            <Link href={`/${locale}/mini/${row.id}`} className="font-semibold underline hover:text-accent">
              {t("cabinetMini.openPublic")}
            </Link>
          </p>
        )}
      </div>

      {row.state !== "MOVED" && (
        <MiniForm
          locale={locale}
          miniId={row.id}
          initial={{
            title: row.title,
            description: row.description ?? "",
            categoryKey: row.categoryKey,
            unit: row.unit,
            quantity: row.quantity === null ? "" : String(row.quantity),
            price: row.price === null ? "" : String(row.price),
            currency: row.currency,
            negotiable: row.negotiable,
            handover: row.handover,
            zoneLat: row.zoneLat,
            zoneLon: row.zoneLon,
            zoneLabel: row.zoneLabel ?? "",
            radiusKm: row.radiusKm,
            termDays: row.termDays,
            photos: row.photos,
            videoUrl: row.videoUrl,
            homeFoodAck: row.homeFoodAck,
          }}
          published={row.publishedAt !== null}
          assistLanguage={pickLocale(user.preferredLocale)}
        />
      )}

      <div className="mt-6">
        <h2 className="mb-3 text-[16px] font-bold">{t("cabinetMini.actions.title")}</h2>
        <MiniActions
          locale={locale}
          miniId={row.id}
          state={row.state}
          termDays={row.termDays}
          companies={companies}
        />
      </div>
    </CabinetSectionShell>
  );
}
