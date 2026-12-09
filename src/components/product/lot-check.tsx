/**
 * Ответ про **его** партию (ТЗ WPP 13А.1, слайс FA): человек отсканировал метку на
 * упаковке и пришёл сюда с кодом в адресе.
 *
 * Голос блока зависит от того, что мы знаем, и три состояния нельзя смешивать:
 * **отозвана** — громко, с причиной и инструкцией; **не отозвана, хотя отзыв есть** —
 * спокойно и прямо, иначе общая плашка напугает зря; **такой партии мы не знаем** — тоже
 * прямо: учёт партий включается по желанию (EY), и выдать молчание данных за безопасность
 * нельзя.
 */
import { useFormatter, useTranslations } from "next-intl";
import type { LotCheckView } from "@/lib/products/lot-check";

export function LotCheckBlock({ view }: { view: LotCheckView }) {
  const t = useTranslations("products.lotCheck");
  const f = useFormatter();
  const expiry = view.expiry;

  return (
    <section
      className={`mb-5 rounded-[14px] border p-4 ${
        view.recalled ? "border-danger bg-danger/5" : "border-hairline bg-card"
      }`}
    >
      <p className="text-[11px] uppercase tracking-[0.15em] text-muted">
        {t("kicker")}
      </p>
      <p className="mt-1 break-words font-mono text-[15px] font-semibold">
        {view.code}
      </p>

      {view.recalled && view.recall ? (
        <div className="mt-3 space-y-1.5 text-[12.5px] leading-snug">
          <p className="text-[14px] font-semibold text-danger">
            {t("recalled")}
          </p>
          <p>
            <span className="text-muted">{t("reason")}: </span>
            {view.recall.reason}
          </p>
          <p className="font-medium">
            <span className="font-normal text-muted">{t("instruction")}: </span>
            {view.recall.instruction}
          </p>
        </div>
      ) : (
        <p className="mt-3 text-[12.5px] leading-snug">
          {view.otherRecall ? t("notRecalledOther") : t("notRecalled")}
        </p>
      )}

      {/* У отозванной партии срок не печатаем: отзыв старше срока (правило `lotState`
          EY), а «годен до» рядом с «не используйте» — противоречие внутри одного блока. */}
      {view.recalled ? null : (
        <p className="mt-3 text-[12.5px] leading-snug text-muted">
          {expiry.kind === "unknown" ? (
            t("unknownLot")
          ) : expiry.kind === "none" ? (
            t("noExpiry")
          ) : expiry.kind === "mixed" ? (
            t("mixedExpiry")
          ) : expiry.kind === "expired" ? (
            <span className="font-medium text-danger">
              {t("expired", {
                date: f.dateTime(expiry.date, { dateStyle: "medium" }),
              })}
            </span>
          ) : (
            t("expires", {
              date: f.dateTime(expiry.date, { dateStyle: "medium" }),
            })
          )}
        </p>
      )}
    </section>
  );
}
