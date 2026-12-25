import { getTranslations } from "next-intl/server";
import { intlLocale } from "@/lib/locales";
import type { CertRow } from "@/lib/certificates/read";

/**
 * Строка сертификата — одна на кабинет продавца и кабинет владельца (урок BX о двух
 * сборках одной витрины). Что видит только продавец, решает вызывающий (`children`).
 */
export async function CertificateRowView({
  cert,
  locale,
  title,
  showIssuedTo,
  children,
}: {
  cert: CertRow;
  locale: string;
  title: string;
  showIssuedTo: boolean;
  children?: React.ReactNode;
}) {
  const t = await getTranslations("cabinetCertificates");
  const loc = intlLocale(locale);
  const money = (v: number) => new Intl.NumberFormat(loc, { style: "currency", currency: cert.currency }).format(v);
  const date = (d: Date) => new Intl.DateTimeFormat(loc, { dateStyle: "medium", timeZone: "UTC" }).format(d);
  const tone =
    cert.state === "active" ? "text-up" : cert.state === "cancelled" || cert.state === "expired" ? "text-down" : "text-muted";
  return (
    <li className="rounded-[14px] border border-hairline bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 break-words text-[15px] font-semibold">{title}</p>
        <span className={`text-[12px] font-semibold ${tone}`}>{t(`state.${cert.state}`)}</span>
      </div>
      <p className="num mt-2 text-[22px] font-bold">{money(cert.balance)}</p>
      <p className="mt-1 text-[12.5px] leading-snug text-muted">
        {t("row.of", { amount: money(cert.amount) })} · {t("row.until", { until: date(cert.expiresAt) })}
      </p>
      <p className="num mt-1 text-[12px] text-muted">{cert.codePrefix}…</p>
      {showIssuedTo && (cert.issuedToName || cert.issuedToEmail) ? (
        <p className="mt-1 break-words text-[12.5px] text-muted">
          {t("row.issuedTo", { who: [cert.issuedToName, cert.issuedToEmail].filter(Boolean).join(" · ") })}
        </p>
      ) : null}
      {cert.state === "cancelled" && cert.cancelReason ? (
        <p className="mt-1 break-words text-[12.5px] text-muted">{t("row.cancelReason", { reason: cert.cancelReason })}</p>
      ) : null}
      {cert.redemptions.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-[12.5px] font-semibold">
            {t("row.history", { count: cert.redemptions.length })}
          </summary>
          <ul className="mt-2 space-y-1 text-[12.5px]">
            {cert.redemptions.map((r) => (
              <li key={r.id} className="flex justify-between gap-3">
                <span className="text-muted">
                  {date(r.at)} · {t("row.receipt", { number: r.saleNumber })}
                  {r.reversed ? ` · ${t("row.reversed")}` : ""}
                </span>
                <span className="num">{r.reversed ? money(r.amount) : `−${money(r.amount)}`}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {children ? <div className="mt-3">{children}</div> : null}
    </li>
  );
}
