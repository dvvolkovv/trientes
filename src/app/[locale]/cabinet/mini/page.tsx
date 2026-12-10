import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { listOwnMinis } from "@/lib/mini/read";
import { MINI_LIVE_MAX } from "@/lib/mini/rules";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Свои мини-паспорта (слайс DN). Показываются все, включая истёкшие, проданные и
 * перенесённые: это история человека, а не только то, что сейчас на карте (приём списка
 * записей на занятия DI).
 */
export default async function CabinetMiniPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/mini");
  const t = await getTranslations();
  const rows = await listOwnMinis(user.id);
  const live = rows.filter((r) => r.state === "LIVE").length;

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinetMini.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetMini.intro")}</p>

      <Link href={`/${locale}/cabinet/mini/new`} className={`${ADMIN_BUTTON} mb-4`}>
        {t("cabinetMini.create")}
      </Link>

      <p className="mb-4 text-[12.5px] text-muted">
        {t("cabinetMini.liveCount", { live, max: MINI_LIVE_MAX })}
      </p>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{t("cabinetMini.empty")}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className={CARD_PANEL}>
              <Link href={`/${locale}/cabinet/mini/${row.id}`} className="flex items-start gap-3">
                {row.photos[0] ? (
                  // Свой файл, отдаёт nginx — обычный <img>, как во всех медиа проекта.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={row.photos[0]}
                    alt=""
                    className="h-16 w-16 shrink-0 rounded-[12px] border border-hairline object-cover"
                  />
                ) : (
                  <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[12px] border border-hairline bg-card-alt text-[20px]">
                    🥕
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{row.title}</span>
                  <span className="mt-1 block text-[12.5px] text-muted">
                    {t(`cabinetMini.state.${row.state}`)}
                    {row.price !== null
                      ? ` · ${row.price.toLocaleString(intlLocale(locale), { maximumFractionDigits: 2 })} ${row.currency}`
                      : row.negotiable
                        ? ` · ${t("mini.negotiable")}`
                        : ""}
                  </span>
                  {row.expiresAt && row.state === "LIVE" && (
                    <span className="mt-1 block text-[12px] text-muted">
                      {t("cabinetMini.until", {
                        date: row.expiresAt.toLocaleDateString(intlLocale(locale)),
                      })}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-6 text-[12px] text-muted">{t("cabinetMini.rules")}</p>
    </CabinetSectionShell>
  );
}
