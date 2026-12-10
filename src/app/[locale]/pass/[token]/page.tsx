import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { hashPassToken, passCheckUrl } from "@/lib/passes/code";
import { readPassByTokenHash } from "@/lib/passes/read";
import { markAllowed } from "@/lib/passes/rules";
import { PassCardBlock, revertReasonLabel } from "@/components/passes/pass-card-block";
import { MarkVisit, RevertVisit } from "@/components/passes/pass-actions";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Страница-предъявитель абонемента: её адрес и несёт QR с карточки (слайс DJ). Поэтому
 * `noindex`, как у билета DI и копии чека CK.
 *
 * Показывает **разное**, и это главное решение экрана. Ссылка — предъявитель: скриншот
 * карточки может уйти кому угодно, поэтому по ссылке видно ровно то, что и так напечатано
 * на карточке (предприятие, название, состояние, остаток, срок, имя владельца). А **даты
 * посещений и кнопку списания видит только сотрудник** предприятия-выпустившего: история
 * посещений — персональные данные. Сканирует абонемент сотрудник, и ему видно всё — ровно
 * как просил владелец.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PassCheckPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("passes");
  const pass = await readPassByTokenHash(hashPassToken(token));
  if (!pass) notFound();

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  let staffSees = false;
  let staffMarks = false;
  if (userId) {
    const { company, permissions } = await getViewerCompanyById(pass.companyId);
    if (company && !company.suspendedAt && !company.deletedAt) {
      staffSees = canSeeSection(permissions, "classes");
      staffMarks = canEditSection(permissions, "classes");
    }
  }
  const isHolder = Boolean(userId && pass.holderUserId === userId);

  const allowed = markAllowed(pass, {
    now: new Date(),
    lastVisitAt: pass.visits.find((v) => !v.revertedAt)?.at ?? null,
    productId: null,
    appliesToProductId: pass.appliesToProductId,
  });
  const live = pass.visits.filter((v) => !v.revertedAt);

  return (
    <main className={`${ADMIN_COLUMN} max-w-[520px] py-8`}>
      <PassCardBlock pass={pass} locale={locale} qrText={passCheckUrl(locale, token)} />

      {pass.state === "CANCELLED" && pass.cancelReason ? (
        <p className="mt-4 rounded-md border border-hairline p-3 text-[13px] text-muted">
          {t("cancelledWith", { reason: pass.cancelReason })}
        </p>
      ) : null}

      {staffMarks ? (
        <section className="mt-6">
          <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("mark.heading")}</h2>
          <MarkVisit passId={pass.id} used={pass.usedVisits} blocked={allowed.ok ? null : allowed.reason} />
        </section>
      ) : null}

      {staffSees ? (
        <section className="mt-8">
          <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">
            {t("history.heading", { count: live.length })}
          </h2>
          {pass.visits.length === 0 ? (
            <p className="text-sm text-muted">{t("history.empty")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pass.visits.map((v) => (
                <li key={v.id} className="rounded-[18px] border border-hairline bg-card p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="num text-[13px] font-semibold">
                      {new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(v.at)}
                    </span>
                    {v.revertedAt ? (
                      <span className="text-[12px] text-muted">{t("history.reverted")}</span>
                    ) : null}
                  </div>
                  {v.slotProductName ? (
                    <p className="mt-1 text-[12px] text-muted">{v.slotProductName}</p>
                  ) : (
                    <p className="mt-1 text-[12px] text-muted">{t("history.atDoor")}</p>
                  )}
                  {v.note ? <p className="mt-1 text-[12px]">{v.note}</p> : null}
                  {v.revertReason ? (
                    <p className="mt-1 text-[12px] text-muted">{t("history.reason", { reason: revertReasonLabel(v.revertReason, t) })}</p>
                  ) : null}
                  {staffMarks && !v.revertedAt ? <RevertVisit visitId={v.id} /> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <p className="mt-6 text-[12px] text-muted">{t("staffOnlyHistory")}</p>
      )}

      {isHolder ? (
        <p className="mt-6 text-[13px]">
          <Link href={`/${locale}/cabinet/passes/${pass.id}`} className="text-muted underline">
            {t("openInCabinet")}
          </Link>
        </p>
      ) : null}
    </main>
  );
}
