"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { issuePasses } from "@/app/actions/passes";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

export type PassOfferOption = {
  productId: string;
  name: string;
  visits: number | null;
  validDays: number | null;
};

/**
 * Выпуск абонемента рукой продавца (слайс DJ): продали по бумаге, подарили,
 * компенсировали. Обычный путь — касса: продажа строки типа «абонемент» выпускает его
 * сама, и второго нажатия, которое можно забыть, у кассира нет.
 *
 * Коды показываются **один раз, здесь**: дальше в базе только их хеш, и восстановить
 * прежний код нечем — так задумано (дамп таблицы не должен давать чужой абонемент).
 */
export function IssuePassForm({ companyId, locale, offers }: { companyId: string; locale: string; offers: PassOfferOption[] }) {
  const t = useTranslations("cabinetPasses.issue");
  const router = useRouter();
  const [productId, setProductId] = useState(offers[0]?.productId ?? "");
  const [visits, setVisits] = useState("");
  const [validDays, setValidDays] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [count, setCount] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<{ number: number; code: string }[] | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [pending, start] = useTransition();

  const field = "w-full rounded-md border border-hairline bg-card px-3 py-2 text-sm";
  const chosen = offers.find((o) => o.productId === productId);

  if (offers.length === 0) {
    return <p className="text-sm text-muted">{t("noOffers")}</p>;
  }

  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("product")}</span>
        <select className={field} value={productId} onChange={(e) => setProductId(e.target.value)}>
          {offers.map((o) => (
            <option key={o.productId} value={o.productId}>
              {o.name}
            </option>
          ))}
        </select>
      </label>

      {chosen ? (
        <p className="text-[12px] text-muted">
          {t("defaults", {
            visits: chosen.visits === null ? t("unlimited") : t("visitsValue", { count: chosen.visits }),
            // Число без слова читалось как «30» неизвестно чего (поймано живым прогоном).
            days: chosen.validDays === null ? t("noExpiry") : t("daysValue", { count: chosen.validDays }),
          })}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("visits")}</span>
          <input className={field} value={visits} onChange={(e) => setVisits(e.target.value)} inputMode="numeric" />
        </label>
        <label className="block space-y-1">
          <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("validDays")}</span>
          <input className={field} value={validDays} onChange={(e) => setValidDays(e.target.value)} inputMode="numeric" />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("email")}</span>
        <input className={field} value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" autoComplete="off" />
      </label>
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("name")}</span>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </label>
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("count")}</span>
        <input className={field} value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" />
      </label>

      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending || !productId}
        onClick={() =>
          start(async () => {
            setError(null);
            setCodes(null);
            const r = await issuePasses(companyId, productId, locale, { visits, validDays, email, name, count });
            if (r.ok) {
              setCodes(r.codes);
              setEmailed(r.emailed);
              router.refresh();
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {error ? <p className="text-[13px] font-semibold text-down">{t(`error.${error}`)}</p> : null}

      {codes ? (
        <div className="space-y-2 rounded-[18px] border border-accent/40 bg-card p-3">
          <p className="text-[13px] font-semibold">{t("codesTitle")}</p>
          <ul className="space-y-1">
            {codes.map((c) => (
              <li key={c.number} className="num text-[15px] tracking-[0.12em]">
                #{c.number} · {c.code}
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-muted">{emailed ? t("emailSent", { email }) : t("emailNotSent")}</p>
          <p className="text-[12px] text-muted">{t("codesOnce")}</p>
        </div>
      ) : null}
    </div>
  );
}
