import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { passCheckUrl, passTokenFor } from "@/lib/passes/code";
import { readCompanyPass } from "@/lib/passes/read";
import { markAllowed } from "@/lib/passes/rules";
import { PassCardBlock, revertReasonLabel, visitsValue } from "@/components/passes/pass-card-block";
import { CancelPass, MarkVisit, ReissueCode, RevertVisit } from "@/components/passes/pass-actions";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Абонемент глазами продавца (слайс DJ): карточка, история посещений, повторный код и
 * отмена. Карточка та же, что видит покупатель — одна сборка на все поверхности.
 *
 * **QR продавцу не показываем**: предъявитель принадлежит владельцу абонемента, и
 * печатать его в кабинете продавца значило бы раздать карточку всей смене.
 */
export default async function CompanyPassPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; passId: string }>;
}) {
  const { locale, id, passId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetPasses");
  const tp = await getTranslations("passes");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "classes")) notFound();
  const canEdit = canEditSection(permissions, "classes");

  const pass = await readCompanyPass(company.id, passId);
  if (!pass) notFound();
  const allowed = markAllowed(pass, {
    now: new Date(),
    lastVisitAt: pass.visits.find((v) => !v.revertedAt)?.at ?? null,
    productId: null,
    appliesToProductId: pass.appliesToProductId,
  });
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const live = pass.visits.filter((v) => !v.revertedAt);

  return (
    <main className="mx-auto max-w-[620px] px-4 py-10 md:px-12">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-6 text-xs text-muted">
        <Link href={`${base}/passes`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span className="num">#{pass.number}</span>
      </nav>

      <PassCardBlock pass={pass} locale={locale} qrText={null} />

      <dl className="mt-6 flex flex-col gap-2 text-[13px]">
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{t("row.state")}</dt>
          <dd className="num">{tp(`state.${pass.state}`)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{t("row.visits")}</dt>
          <dd className="num">{visitsValue(pass, tp)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{t("row.issued")}</dt>
          <dd className="num">
            {new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium" }).format(pass.createdAt)}
          </dd>
        </div>
        {pass.issuedToEmail ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("row.email")}</dt>
            <dd className="truncate">{pass.issuedToEmail}</dd>
          </div>
        ) : null}
        {pass.status === "ISSUED" ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("row.codePrefix")}</dt>
            <dd className="num">{pass.activationPrefix}…</dd>
          </div>
        ) : null}
        {pass.saleId ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("row.sale")}</dt>
            <dd>
              <Link href={`${base}/sales/${pass.saleId}`} className="underline">
                {t("row.openSale")}
              </Link>
            </dd>
          </div>
        ) : null}
        {pass.cancelReason ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("row.cancelReason")}</dt>
            <dd className="text-end">{pass.cancelReason}</dd>
          </div>
        ) : null}
      </dl>

      {canEdit ? (
        <section className="mt-8 space-y-4">
          <div>
            <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{tp("mark.heading")}</h2>
            <MarkVisit passId={pass.id} used={pass.usedVisits} blocked={allowed.ok ? null : allowed.reason} />
          </div>
          {pass.status === "ISSUED" ? (
            <div>
              <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("reissue.heading")}</h2>
              <ReissueCode companyId={company.id} passId={pass.id} locale={locale} email={pass.issuedToEmail} />
            </div>
          ) : null}
          {pass.status !== "CANCELLED" ? (
            <div>
              <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("cancel.heading")}</h2>
              <CancelPass companyId={company.id} passId={pass.id} />
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="mt-8">
        <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">
          {tp("history.heading", { count: live.length })}
        </h2>
        {pass.visits.length === 0 ? (
          <p className="text-sm text-muted">{tp("history.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pass.visits.map((v) => (
              <li key={v.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="num text-[13px] font-semibold">
                    {new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(v.at)}
                  </span>
                  {v.revertedAt ? <span className="text-[12px] text-muted">{tp("history.reverted")}</span> : null}
                </div>
                <p className="mt-1 text-[12px] text-muted">{v.slotProductName ?? tp("history.atDoor")}</p>
                {v.note ? <p className="mt-1 text-[12px]">{v.note}</p> : null}
                {v.revertReason ? (
                  <p className="mt-1 text-[12px] text-muted">{tp("history.reason", { reason: revertReasonLabel(v.revertReason, tp) })}</p>
                ) : null}
                {canEdit && !v.revertedAt ? <RevertVisit visitId={v.id} /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
