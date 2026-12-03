"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { requestDossierAccess } from "@/app/actions/dossier";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { DOSSIER_NOTE_MAX } from "@/lib/specialists/dossier";

/**
 * «Запросить доступ к досье» на публичной карточке специалиста (слайс DF).
 *
 * Кнопку видит **только** носитель права `hiring` в залистованном предприятии —
 * уровень 1 о досье не говорит ничего, и постороннему тут нет даже намёка.
 * Предприятие выбирает человек, если их у него несколько: молчаливый выбор
 * первого попросил бы доступ не от того лица (та же причина, по которой маршрут
 * файла требует `?company=`).
 */

export type HiringCompany = {
  id: string;
  name: string;
  /** Состояние доступа этого предприятия: открыт, запрошен, отказан. */
  state: "none" | "requested" | "granted" | "denied";
};

export function DossierRequestButton({
  locale,
  username,
  companies,
  /** Просить нельзя прямо сейчас (суточный потолок) — кнопка гаснет со словами (правило BG). */
  blockedReason,
}: {
  locale: string;
  username: string;
  companies: HiringCompany[];
  blockedReason: string | null;
}) {
  const t = useTranslations("dossier");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [note, setNote] = useState("");
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");

  const granted = companies.find((c) => c.state === "granted");
  if (granted) {
    return (
      <Link href={`/${locale}/cabinet/companies/${granted.id}/dossiers/${username}`} className={CARD_ACTION}>
        {t("request.openDossier")}
      </Link>
    );
  }

  if (sent) return <p className="text-[13px] font-semibold text-accent">{t("request.sent")}</p>;

  const waiting = companies.find((c) => c.state === "requested");

  function send() {
    setErr(null);
    start(async () => {
      const res = await requestDossierAccess({ companyId, username, note });
      if (res.ok) {
        setSent(true);
        router.refresh();
      } else setErr(t(`request.err.${res.reason}`));
    });
  }

  if (!open) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={Boolean(blockedReason) || Boolean(waiting)}
          className={CARD_ACTION}
        >
          {t("request.button")}
        </button>
        {waiting && <p className="text-[12px] text-muted">{t("request.waiting")}</p>}
        {!waiting && blockedReason && <p className="text-[12px] text-muted">{blockedReason}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-[16px] border border-hairline bg-card-alt p-3">
      {companies.length > 1 && (
        <div>
          <span className="mb-1 block text-[11px] uppercase tracking-wider text-muted">
            {t("request.pickCompany")}
          </span>
          <div className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCompanyId(c.id)}
                className={`min-h-[44px] rounded-[12px] border px-3 text-[13px] transition-colors ${
                  companyId === c.id ? "border-accent bg-accent/10 font-semibold" : "border-hairline bg-card"
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <label className="mb-1 block text-[11px] uppercase tracking-wider text-muted" htmlFor="dossier-note">
          {t("request.noteLabel")}
        </label>
        <textarea
          id="dossier-note"
          rows={3}
          maxLength={DOSSIER_NOTE_MAX}
          className="w-full rounded-md border border-hairline bg-bg-tint px-3 py-2 text-[13px]"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
      <button type="button" onClick={send} disabled={pending || !companyId} className={ADMIN_BUTTON}>
        {t("request.send")}
      </button>
      <button type="button" onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
        {t("cancel")}
      </button>
      <p className="text-[12px] text-muted">{t("request.hint")}</p>
    </div>
  );
}
