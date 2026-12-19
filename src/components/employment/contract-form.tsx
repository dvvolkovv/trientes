"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveEmploymentDraft } from "@/app/actions/employment";
import { ADMIN_BUTTON, ADMIN_TILE_CHOICE, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { EMPLOYMENT_KINDS, RATE_UNITS, RATE_CURRENCIES } from "@/lib/employment/rules";

const INPUT = "w-full rounded-[12px] border border-hairline bg-card px-3 py-2";
const LABEL = "block text-[12.5px] font-semibold mb-1";

export type TeamRoleOption = { id: string; name: string };

/**
 * Форма условий договора (слайс HK). Поля ровно те, что называет ТЗ: должность и роль в
 * кабинете, ставка, график, дата начала, испытательный срок, срок предупреждения и условия
 * расторжения. Прозу договора пишет предприятие: Trientes трудовых договоров не сочиняет.
 */
export function ContractForm({
  companyId,
  teamRoles,
  minNoticeDays,
  country,
}: {
  companyId: string;
  teamRoles: TeamRoleOption[];
  minNoticeDays: number | null;
  country: string | null;
}) {
  const t = useTranslations("employment");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [person, setPerson] = useState("");
  const [kind, setKind] = useState<string>("EMPLOYMENT");
  const [position, setPosition] = useState("");
  const [role, setRole] = useState("VIEWER");
  const [roleId, setRoleId] = useState("");
  const [rateAmount, setRateAmount] = useState("");
  const [rateCurrency, setRateCurrency] = useState<string>(RATE_CURRENCIES[0] ?? "EUR");
  const [rateUnit, setRateUnit] = useState("MONTH");
  const [hoursPerWeek, setHours] = useState("");
  const [scheduleNote, setSchedule] = useState("");
  const [startDate, setStart] = useState("");
  const [probationUntil, setProbation] = useState("");
  const [noticeDays, setNotice] = useState(String(minNoticeDays ?? 14));
  const [terms, setTerms] = useState("");

  if (!open) {
    return (
      <button type="button" className={ADMIN_BUTTON} onClick={() => setOpen(true)}>
        {t("newContract")}
      </button>
    );
  }

  return (
    <section className="rounded-[16px] border border-hairline p-4">
      <h2 className="text-[16px] font-semibold mb-3">{t("newContract")}</h2>

      <label className={LABEL}>{t("personLabel")}</label>
      <input className={INPUT} value={person} onChange={(e) => setPerson(e.target.value)} placeholder="@username" />
      <p className="text-[12px] text-muted mt-1 mb-4">{t("personHint")}</p>

      <label className={LABEL}>{t("kindLabel")}</label>
      <div className="grid grid-cols-2 gap-2 mb-4">
        {EMPLOYMENT_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, kind === k).className}`}
            onClick={() => setKind(k)}
          >
            {t(`kind.${k}` as "kind.EMPLOYMENT")}
          </button>
        ))}
      </div>

      <label className={LABEL}>{t("positionLabel")}</label>
      <input className={INPUT} value={position} onChange={(e) => setPosition(e.target.value)} />

      <div className="grid gap-3 md:grid-cols-2 mt-4">
        <div>
          <label className={LABEL}>{t("roleLabel")}</label>
          <select className={INPUT} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="VIEWER">VIEWER</option>
            <option value="EDITOR">EDITOR</option>
          </select>
          <p className="text-[12px] text-muted mt-1">{t("roleHint")}</p>
        </div>
        <div>
          <label className={LABEL}>{t("teamRoleLabel")}</label>
          <select className={INPUT} value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">{t("teamRoleNone")}</option>
            {teamRoles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3 mt-4">
        <div>
          <label className={LABEL}>{t("rateLabel")}</label>
          <input className={INPUT} inputMode="decimal" value={rateAmount} onChange={(e) => setRateAmount(e.target.value)} />
        </div>
        <div>
          <label className={LABEL}>{t("currencyLabel")}</label>
          <select className={INPUT} value={rateCurrency} onChange={(e) => setRateCurrency(e.target.value)}>
            {RATE_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>{t("rateUnitLabel")}</label>
          <select className={INPUT} value={rateUnit} onChange={(e) => setRateUnit(e.target.value)}>
            {RATE_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(`rateUnit.${u}` as "rateUnit.HOUR")}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-[12px] text-muted mt-1">{t("rateHint")}</p>

      <div className="grid gap-3 md:grid-cols-2 mt-4">
        <div>
          <label className={LABEL}>{t("hoursLabel")}</label>
          <input className={INPUT} inputMode="numeric" value={hoursPerWeek} onChange={(e) => setHours(e.target.value)} />
        </div>
        <div>
          <label className={LABEL}>{t("scheduleLabel")}</label>
          <input
            className={INPUT}
            value={scheduleNote}
            onChange={(e) => setSchedule(e.target.value)}
            placeholder={t("schedulePlaceholder")}
          />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3 mt-4">
        <div>
          <label className={LABEL}>{t("startLabel")}</label>
          <input className={INPUT} type="date" value={startDate} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div>
          <label className={LABEL}>{t("probationLabel")}</label>
          <input className={INPUT} type="date" value={probationUntil} onChange={(e) => setProbation(e.target.value)} />
        </div>
        <div>
          <label className={LABEL}>{t("noticeLabel")}</label>
          <input className={INPUT} inputMode="numeric" value={noticeDays} onChange={(e) => setNotice(e.target.value)} />
          <p className="text-[12px] text-muted mt-1">
            {minNoticeDays != null && country
              ? t("noticeMinimum", { days: minNoticeDays })
              : t("noticeNoMinimum")}
          </p>
        </div>
      </div>

      <label className={`${LABEL} mt-4`}>{t("termsLabel")}</label>
      <textarea className={`${INPUT} min-h-[120px]`} value={terms} onChange={(e) => setTerms(e.target.value)} />
      <p className="text-[12px] text-muted mt-1">{t("termsHint")}</p>

      {error ? <p className="text-[12.5px] text-down font-semibold mt-3">{error}</p> : null}

      <div className="mt-4 grid gap-2 md:grid-cols-2">
        <button
          type="button"
          disabled={pending}
          className={saveButtonClass(true)}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const r = await saveEmploymentDraft({
                companyId,
                personIdentifier: person,
                form: {
                  kind,
                  position,
                  role,
                  roleId: roleId || null,
                  rateAmount,
                  rateCurrency,
                  rateUnit,
                  hoursPerWeek,
                  scheduleNote,
                  startDate,
                  probationUntil,
                  noticeDays,
                  terms,
                },
              });
              if (r.ok) {
                setOpen(false);
                router.refresh();
                return;
              }
              const reason = (r as { reason: string }).reason;
              const minimum = (r as { minimum?: number }).minimum;
              setError(t(`error.${reason}` as "error.not_found", { minimum: minimum ?? 0 }));
            });
          }}
        >
          {t("save")}
        </button>
        <button type="button" className={ADMIN_BUTTON} onClick={() => setOpen(false)} disabled={pending}>
          {t("cancel")}
        </button>
      </div>
    </section>
  );
}
