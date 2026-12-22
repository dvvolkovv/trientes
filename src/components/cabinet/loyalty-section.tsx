import { getFormatter, getTranslations } from "next-intl/server";
import { isNativeLevelKey, levelFor, type LoyaltyTier } from "@/lib/loyalty/levels";
import { readLoyaltyLevels, readLoyaltyProgram } from "@/lib/loyalty/program";
import { readClientTurnover } from "@/lib/loyalty/turnover";

/**
 * «Кэшбэк и уровни» в кабинете покупателя: лестница платформы и своё место на ней.
 *
 * С слайса IE лестница приходит из базы (её правит владелец), а оборот считается по
 * чекам платформы в валюте программы. Нет ни одного такого чека — в функцию уходит
 * `null`, и экран говорит «оборот ещё не считается»: ноль сказал бы, что мы посчитали и
 * у человека ничего нет, а это неправда (правило BD).
 */
export async function LoyaltySection({ userId }: { userId: string }) {
  const [t, format, program, tiers] = await Promise.all([
    getTranslations("loyalty.levels"),
    getFormatter(),
    readLoyaltyProgram(),
    readLoyaltyLevels(),
  ]);
  const turnover = await readClientTurnover(userId, program);
  const standing = levelFor(turnover.amount, tiers);

  const money = (v: number) => {
    try {
      return format.number(v, { style: "currency", currency: program.currency, maximumFractionDigits: 0 });
    } catch {
      return `${v} ${program.currency}`;
    }
  };
  const name = (tier: LoyaltyTier) =>
    tier.title?.trim() ? tier.title : isNativeLevelKey(tier.key) ? t(`names.${tier.key}`) : tier.key;

  return (
    <section id="loyalty">
      {/* Заголовок печатает оболочка раздела — см. `subscriptions-section`. */}
      <p className="text-sm text-muted mb-4">{t("subtitle")}</p>

      <p className="text-sm mb-1">{t("yours", { level: name(standing.level) })}</p>
      <p className="text-xs text-muted mb-4">
        {standing.measured
          ? t("measured", {
              amount: money(turnover.amount ?? 0),
              days: program.turnoverDays,
              receipts: turnover.receipts,
            })
          : t("notMeasured")}
        {turnover.otherCurrencyReceipts > 0 ? ` · ${t("otherCurrency", { count: turnover.otherCurrencyReceipts })}` : ""}
      </p>

      <ul className="space-y-2">
        {tiers.map((l) => (
          <li
            key={l.key}
            className={`flex items-center gap-3 border rounded-md px-3 py-2.5 ${
              l.key === standing.level.key ? "border-accent" : "border-hairline"
            }`}
          >
            <span className="font-medium">{name(l)}</span>
            <span className="num text-xs text-muted">{t("from", { amount: money(l.minTurnover) })}</span>
            <span className="num text-xs text-muted ms-auto">
              {l.bonusPercent > 0 ? t("bonus", { points: l.bonusPercent }) : t("noBonus")}
            </span>
          </li>
        ))}
      </ul>

      <p className="text-[11px] text-muted mt-3">{t("note")}</p>
    </section>
  );
}
