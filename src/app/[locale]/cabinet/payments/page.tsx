import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { PersonalPaySection } from "@/components/cabinet/personal-pay-section";
import { csrfToken } from "@/lib/csrf";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { loginFresh } from "@/lib/pay-link/rules";
import { payCabinetHref, payHref } from "@/lib/pay-link/parse";
import { readPersonalPayState, widgetSnippet } from "@/lib/pay-link/personal";

export const dynamic = "force-dynamic";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/**
 * Личный приём платежей (слайс IA) — короткая дорога: кошелёк, ссылка, QR, виджет.
 *
 * Ни предприятия, ни роли, ни верификации: калитка — сам сеанс. Этим экран и отличается
 * от `/cabinet/companies/[id]/payments`, где правится получатель денег **предприятия** и
 * потому стоит `requireOwner`.
 */
export default async function PersonalPaymentsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("personalPay");

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/cabinet/payments`)}`);

  const [state, csrf, freshAt] = await Promise.all([
    readPersonalPayState(userId),
    csrfToken(),
    currentFreshLoginAt(),
  ]);

  const link = state.link;
  const payUrl = link && link.hiddenAt === null ? `${SITE}${payHref(locale, link.linkId)}` : null;

  return (
    <main className="mx-auto w-full max-w-[760px] overflow-x-clip px-4 py-8 md:px-6">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>

      <header className="mb-4">
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="mt-1 text-[13px] leading-snug text-muted">{t("subtitle")}</p>
      </header>

      <PersonalPaySection
        locale={locale}
        csrf={csrf ?? ""}
        cabinetHref={payCabinetHref(locale)}
        payUrl={payUrl}
        snippet={link && link.hiddenAt === null ? widgetSnippet(link.linkId, t("share.widgetLabel")) : null}
        current={
          link
            ? {
                linkId: link.linkId,
                merchantId: link.merchantId,
                merchantName: link.merchantName,
                title: link.title,
                amount: link.amount,
                unit: link.unit,
                coinSymbol: link.coinSymbol,
                checkedAt: link.checkedAt.toISOString(),
                disabled: link.disabledAt !== null,
                hidden: link.hiddenAt !== null,
              }
            : null
        }
        loginFresh={loginFresh(freshAt, new Date())}
        reauthHref={`/${locale}/cabinet/reauth?next=${encodeURIComponent(`/${locale}/cabinet/payments`)}`}
      />

      <p className="mt-6 text-[12.5px] leading-snug text-muted">{t("fullServiceNote")}</p>
    </main>
  );
}
