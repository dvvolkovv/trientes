"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { createLifeTrip, renewLifeTrip, revokeLifeTrip } from "@/app/actions/life";

export type TripRow = {
  id: string;
  title: string;
  fromDay: string;
  toDay: string;
  state: "live" | "expired" | "revoked";
  untilLabel: string;
  rangeLabel: string;
};

const FIELD = "h-11 w-full rounded-[12px] border border-hairline bg-bg px-3 text-sm";

/**
 * «Поделиться поездкой» (слайс JL). Ссылка показывается один раз — в базе её нет, только
 * отпечаток; «новая ссылка» гасит прежнюю. Наружу уходят места и даты, без сумм и состава.
 */
export function LifeTrips({ locale, trips, today, monthStart }: { locale: string; trips: TripRow[]; today: string; monthStart: string }) {
  const t = useTranslations("lifeTrip");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<{ id: string | null; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const show = (id: string | null, url: string) => {
    setLink({ id, url });
    setCopied(false);
  };

  const create = () =>
    start(async () => {
      setErr(null);
      const r = await createLifeTrip({ title, fromDay: from, toDay: to, locale });
      if (!r.ok) return setErr(r.reason);
      show(null, r.url);
      setTitle("");
      router.refresh();
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-3 rounded-[18px] border border-hairline bg-card p-4">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      <p className="text-sm text-muted">{t("hint")}</p>

      <label className="block space-y-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t("name")}</span>
        <input className={FIELD} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder={t("namePlaceholder")} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block min-w-0 space-y-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t("from")}</span>
          <input type="date" className={FIELD} value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block min-w-0 space-y-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t("to")}</span>
          <input type="date" className={FIELD} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <button type="button" className={ADMIN_BUTTON} disabled={pending || !title.trim()} onClick={create}>
        {t("create")}
      </button>
      {err ? <p className="text-sm text-down">{t(`error.${err}` as never)}</p> : null}

      {link ? (
        <div className="space-y-2 rounded-[14px] border border-emerald-500/40 p-3">
          <p className="text-sm font-semibold">{t("linkReady")}</p>
          <p className="num break-all text-sm">{link.url}</p>
          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={copy}>
            {copied ? t("copied") : t("copy")}
          </button>
          <p className="text-xs text-muted">{t("linkOnce")}</p>
        </div>
      ) : null}

      {trips.length > 0 ? (
        <ul className="space-y-2 pt-1">
          {trips.map((tr) => (
            <li key={tr.id} className="space-y-2 rounded-[14px] border border-hairline p-3">
              <p className="break-words font-semibold">{tr.title}</p>
              <p className="text-sm text-muted">{tr.rangeLabel}</p>
              <p className="text-xs text-muted">{t(`state.${tr.state}`, { until: tr.untilLabel })}</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={ADMIN_BUTTON_SECONDARY}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      setErr(null);
                      const r = await renewLifeTrip(tr.id, locale);
                      if (!r.ok) return setErr(r.reason);
                      show(tr.id, r.url);
                      router.refresh();
                    })
                  }
                >
                  {t("renew")}
                </button>
                {tr.state === "live" ? (
                  <button
                    type="button"
                    className={ADMIN_BUTTON_DANGER}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        setErr(null);
                        const r = await revokeLifeTrip(tr.id);
                        if (!r.ok) return setErr(r.reason);
                        if (link?.id === tr.id) setLink(null);
                        router.refresh();
                      })
                    }
                  >
                    {t("revoke")}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
