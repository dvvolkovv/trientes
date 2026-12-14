import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ADMIN_TILE } from "@/lib/admin-ui";
import { readMyLinks } from "@/lib/referrals/store";
import { referralState, REFERRAL_HOLD_DAYS } from "@/lib/referrals/rules";

export const dynamic = "force-dynamic";

/**
 * «Мои рекомендации» (слайс GI, ТЗ: «все созданные ссылки, переходы, покупки,
 * начисленный и ожидающий кешбэк, по каждой карточке»).
 *
 * Переходов числом здесь нет: показ честно считает только счётчик в браузере, которого
 * у нас нет (решения BG и BY). Вместо него — то, что мы наблюдали сами: закрепил ли
 * ссылку человек и купил ли он. Итога поверх валют тоже нет: суммы разных валют не
 * складываются (CK, CL, EI).
 */
export default async function CabinetReferralsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/referrals");
  const [t, tc, format] = await Promise.all([
    getTranslations("referrals"),
    getTranslations(),
    getFormatter(),
  ]);

  const links = await readMyLinks(user.id);
  const now = new Date();

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("cabinet.kicker")}
      title={t("mine.title")}
      backLabel={tc("cabinet.hub.back")}
    >
      <p className="text-sm leading-snug text-muted">{t("mine.intro", { days: REFERRAL_HOLD_DAYS })}</p>

      {links.length === 0 ? (
        <p className="text-sm text-muted">{t("mine.empty")}</p>
      ) : (
        <div className="space-y-3">
          {links.map((link) => {
            const state = referralState(link, now);
            const percent = Number(link.rewardPercent);
            const reward =
              link.rewardAmount !== null && link.currency
                ? format.number(Number(link.rewardAmount), { style: "currency", currency: link.currency })
                : null;
            return (
              <div key={link.id} className={`${ADMIN_TILE} block text-start`}>
                <p className="text-sm font-semibold">{link.product.name}</p>
                <p className="mt-1 text-xs text-muted">
                  {t("mine.seller", { company: link.company.displayName })}
                </p>
                <p className="num mt-2 text-xs">
                  <span className="font-semibold">{t(`mine.state.${state}`)}</span>
                  {" · "}
                  {reward ? t("mine.reward", { amount: reward }) : t("mine.rewardPercent", { percent })}
                </p>
                {/* Срок — тот, что сейчас важен: живой ссылке её сутки, купленной — когда
                    кончится срок возврата продавца и обещание станет готовым. */}
                {state === "active" || state === "claimed" ? (
                  <p className="num mt-1 text-[11px] text-muted">
                    {t("mine.expires", { at: format.dateTime(link.expiresAt, { dateStyle: "short", timeStyle: "short" }) })}
                  </p>
                ) : null}
                {state === "hold" && link.holdUntil ? (
                  <p className="num mt-1 text-[11px] text-muted">
                    {t("mine.hold", { at: format.dateTime(link.holdUntil, { dateStyle: "short" }) })}
                  </p>
                ) : null}
                {state === "cancelled" ? (
                  <p className="mt-1 text-[11px] text-muted">{t("mine.cancelled")}</p>
                ) : null}
                {link.claimedBy?.username ? (
                  <p className="num mt-1 text-[11px] text-muted">
                    {t("mine.claimedBy", { who: `@${link.claimedBy.username}` })}
                  </p>
                ) : null}
                <p className="num mt-2 break-all text-[11px] text-muted">{`/${locale}/r/${link.code}`}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* Начисления нет и не обещается: кошелька у платформы нет (BD, CK). */}
      <p className="text-[11px] leading-snug text-muted">{t("mine.note")}</p>
    </CabinetSectionShell>
  );
}
