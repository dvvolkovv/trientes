import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { PersonalPaySection } from "@/components/cabinet/personal-pay-section";
import { WalletPairPanel } from "@/components/cabinet/wallet-pair-panel";
import { csrfToken } from "@/lib/csrf";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { loginFresh } from "@/lib/pay-link/rules";
import { payCabinetHref, payHref } from "@/lib/pay-link/parse";
import { readPersonalPayState, widgetSnippet } from "@/lib/pay-link/personal";
import { latestPairing } from "@/lib/pay-link/pairing-store";
import { pairUrl, pairingState } from "@/lib/pay-link/pairing";
import { intlLocale } from "@/lib/locales";
import { readAcquiringTerms } from "@/lib/pay-link/terms-cache";
import { acquiringFeePercent } from "@/lib/pay-link/terms";
import { readFactor } from "@/lib/pay-link/factor-read";
import { factorDenial } from "@/lib/pay-link/factor";
import { readLastDecidedPayoutChange, readPendingPayoutChange } from "@/lib/pay-link/payout-change";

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

  const [state, csrf, freshAt, terms, pairing, factor, pending, lastDecided] = await Promise.all([
    readPersonalPayState(userId),
    csrfToken(),
    currentFreshLoginAt(),
    // Долю службы спрашивает запас в Redis, а не отрисовка (правило BH): страница не
    // место для сетевого запроса, и прогон воркера держит его свежим.
    readAcquiringTerms(),
    latestPairing(userId, { kind: "personal" }),
    readFactor(userId),
    readPendingPayoutChange({ kind: "personal" }, userId),
    readLastDecidedPayoutChange({ kind: "personal" }, userId),
  ]);
  const now = new Date();
  const factorView = { enrolled: factor.enrolled, fresh: factorDenial(factor, now) === null };
  const here = `/${locale}/cabinet/payments`;

  // Живой код показывается сразу: человек мог уйти со страницы и вернуться, а код ещё
  // жив — второй рядом был бы лишним (правило CV).
  const livePair =
    pairing && pairingState({ ...pairing, kind: "PERSONAL", userId, companyId: null }, new Date()) === "live"
      ? { code: pairing.code, url: pairUrl(pairing.code), expiresAt: pairing.expiresAt.toISOString() }
      : null;

  // Число форматирует сервер (урок FO: ICU у Node и браузера расходится), поэтому в
  // переводе стоит обычный плейсхолдер, а не ICU — иначе прогон переводов его не взял бы
  // (находки BD, BQ, GE, GK).
  const feePercent = acquiringFeePercent(terms?.terms.feePpm ?? null);
  const feeLine =
    feePercent === null
      ? null
      : t("fee", { percent: new Intl.NumberFormat(intlLocale(locale)).format(feePercent) });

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
        {/* Доли нет в ответе службы — строки нет вовсе: «не названо» не ноль (BD). */}
        {feeLine === null ? null : (
          <p className="mt-1 text-[13px] leading-snug text-muted">{feeLine}</p>
        )}
      </header>

      {/* QR сопряжения выдаётся только при подтверждённом факторе и без ждущей просьбы:
          иначе действие его отвергнет (слайс IZ, правило BI). */}
      {factorView.enrolled && factorView.fresh && !pending ? (
        <div className="mb-4">
          <WalletPairPanel locale={locale} csrf={csrf ?? ""} target={{ kind: "personal" }} initial={livePair} />
        </div>
      ) : null}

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
                hiddenReason: link.hiddenReason,
              }
            : null
        }
        loginFresh={loginFresh(freshAt, new Date())}
        reauthHref={`/${locale}/cabinet/reauth?next=${encodeURIComponent(here)}`}
        factor={factorView}
        setupHref={`/${locale}/mfa/setup?next=${encodeURIComponent(here)}`}
        pending={
          pending
            ? {
                merchantName: pending.merchantName,
                linkId: pending.linkId,
                fromMerchantName: pending.fromMerchantName,
                cooldownUntil: pending.cooldownUntil.toISOString(),
                createdAt: pending.createdAt.toISOString(),
                risk: pending.risk,
              }
            : null
        }
        lastDecided={
          lastDecided && !pending
            ? { status: lastDecided.status, merchantName: lastDecided.merchantName, note: lastDecided.decisionNote }
            : null
        }
      />

      <p className="mt-6 text-[12.5px] leading-snug text-muted">{t("fullServiceNote")}</p>
    </main>
  );
}
