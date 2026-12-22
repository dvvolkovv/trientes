"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { removeLoyaltyLevel, saveLoyaltyLevel } from "@/app/actions/loyalty-admin";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

export type TierRow = {
  key: string;
  title: string | null;
  name: string;
  minTurnover: number;
  bonusPercent: number;
  native: boolean;
  clients: number;
};

type Draft = { key: string; title: string; min: string; bonus: string };

/**
 * Лестница уровней глазами владельца (слайс IE). До него она жила в коде, и поменять
 * порог или надбавку можно было только выкладкой.
 *
 * Снос — второе нажатие той же кнопки (приём BT): диалог на телефоне это ещё один экран
 * ради одного слова. Нижняя ступень с нулевым порогом неснимаема по построению — у
 * человека без покупок иначе не стало бы уровня вовсе (правило BD).
 */
export function LoyaltyLevelsEditor({
  tiers,
  currency,
  fromCode,
}: {
  tiers: TierRow[];
  currency: string;
  fromCode: boolean;
}) {
  const t = useTranslations("admin.loyalty.levels");
  const te = useTranslations("admin.loyalty.error");
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const edit = (row: TierRow) => {
    setErr(null);
    setMsg(null);
    setConfirm(null);
    setOpen(row.key);
    setDraft({
      key: row.key,
      title: row.title ?? "",
      min: String(row.minTurnover),
      bonus: String(row.bonusPercent),
    });
  };
  const add = () => {
    setErr(null);
    setMsg(null);
    setConfirm(null);
    setOpen("__new__");
    setDraft({ key: "", title: "", min: "", bonus: "" });
  };
  const close = () => {
    setOpen(null);
    setDraft(null);
  };

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h2 className="text-base font-semibold">{t("heading")}</h2>
        <span className="ms-auto inline-flex w-auto">
          <button type="button" className={`${ADMIN_BUTTON_SECONDARY} !w-auto px-4`} onClick={add}>
            {t("add")}
          </button>
        </span>
      </div>
      {fromCode ? <p className="text-xs text-muted mb-3">{t("fromCode")}</p> : null}

      <div className="overflow-x-auto border border-hairline rounded-md">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-muted">
              <th className="text-start p-2.5">{t("name")}</th>
              <th className="text-end p-2.5">{t("min")}</th>
              <th className="text-end p-2.5">{t("bonus")}</th>
              <th className="text-end p-2.5">{t("clients")}</th>
              <th className="p-2.5"></th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((row) => (
              <tr key={row.key} className="border-t border-hairline">
                <td className="p-2.5 min-w-0">
                  <span className="break-words">{row.name}</span>
                  <span className="block text-[11px] text-muted num">{row.key}</span>
                </td>
                <td className="p-2.5 text-end num">
                  {row.minTurnover} {currency}
                </td>
                <td className="p-2.5 text-end num">+{row.bonusPercent}</td>
                <td className="p-2.5 text-end num">{row.clients}</td>
                <td className="p-2.5 text-end">
                  <button type="button" className="underline text-[13px]" onClick={() => edit(row)}>
                    {t("edit")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && draft ? (
        <div className="mt-4 border border-hairline rounded-md p-4">
          <h3 className="text-sm font-semibold mb-3">{open === "__new__" ? t("add") : t("edit")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 min-w-0">
              <span className={LABEL}>{t("newKey")}</span>
              <input
                className={INPUT}
                value={draft.key}
                readOnly={open !== "__new__"}
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              />
            </label>
            <label className="grid gap-1.5 min-w-0">
              <span className={LABEL}>{t("titleField")}</span>
              <input
                className={INPUT}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
              <span className="text-[12px] text-muted">{t("titleHint")}</span>
            </label>
            <label className="grid gap-1.5 min-w-0">
              <span className={LABEL}>
                {t("min")} ({currency})
              </span>
              <input
                className={INPUT}
                inputMode="decimal"
                value={draft.min}
                onChange={(e) => setDraft({ ...draft, min: e.target.value })}
              />
            </label>
            <label className="grid gap-1.5 min-w-0">
              <span className={LABEL}>{t("bonus")}</span>
              <input
                className={INPUT}
                inputMode="decimal"
                value={draft.bonus}
                onChange={(e) => setDraft({ ...draft, bonus: e.target.value })}
              />
            </label>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setErr(null);
                  setMsg(null);
                  const res = await saveLoyaltyLevel(draft);
                  if (res.ok) {
                    setMsg(t("saved"));
                    close();
                  } else setErr(te(res.reason));
                })
              }
            >
              {t("save")}
            </button>
            {open !== "__new__" ? (
              <button
                type="button"
                className={ADMIN_BUTTON_DANGER}
                disabled={pending}
                onClick={() => {
                  if (confirm !== draft.key) {
                    setConfirm(draft.key);
                    setErr(null);
                    setMsg(t("removeConfirm"));
                    return;
                  }
                  start(async () => {
                    setErr(null);
                    setMsg(null);
                    const res = await removeLoyaltyLevel(draft.key);
                    if (res.ok) {
                      setMsg(t("removed"));
                      close();
                    } else setErr(te(res.reason));
                    setConfirm(null);
                  });
                }}
              >
                {confirm === draft.key ? t("removeConfirm") : t("remove")}
              </button>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" className="underline text-[13px] text-muted" onClick={close}>
              {t("close")}
            </button>
            {msg ? <span className="text-sm text-muted">{msg}</span> : null}
            {err ? <span className="text-sm text-down">{err}</span> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
