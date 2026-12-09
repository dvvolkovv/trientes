"use client";

/**
 * Признак эксперта у предприятия (слайс FD, ТЗ WPP 6). Блок **владельца платформы**:
 * род организации — утверждение, которое подтверждаем мы, и это выдача права, видимого
 * каждому покупателю (разбор AS). Сотруднику очереди блок не показывается вовсе —
 * форма, которую действие отвергает, обманка (правило BI).
 */
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { EXPERT_KINDS } from "@/lib/products/attestation";
import { grantCompanyExpert, revokeCompanyExpert } from "@/app/actions/admin-expert";

export function CompanyExpert({
  companyId,
  current,
}: {
  companyId: string;
  current: { kind: string | null; scope: string | null; note: string | null; since: string | null };
}) {
  const t = useTranslations("admin.company.expert");
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<string>(current.kind ?? "LAB");
  const [scope, setScope] = useState(current.scope ?? "");
  const [note, setNote] = useState(current.note ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function grant() {
    setError(null);
    setDone(null);
    start(async () => {
      const res = await grantCompanyExpert({ companyId, kind, scope, note });
      if (res.ok) setDone(t("saved"));
      else setError(t(`errors.${res.reason}`));
    });
  }

  function revoke() {
    setError(null);
    setDone(null);
    start(async () => {
      const res = await revokeCompanyExpert({ companyId, reason });
      if (res.ok) {
        setDone(t("revoked"));
        setReason("");
      } else setError(t(`errors.${res.reason}`));
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted">{t("hint")}</p>
      {current.kind ? (
        <p className="text-[13px]">{t("currentLine", { kind: t(`kind.${current.kind}`), since: current.since ?? "—" })}</p>
      ) : (
        <p className="text-[13px] text-muted">{t("none")}</p>
      )}

      <div>
        <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-muted">{t("kindLabel")}</span>
        <div className="flex flex-wrap gap-2">
          {EXPERT_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`${ADMIN_TILE_CHOICE} ${kind === k ? "border-accent" : ""}`}
            >
              <span className="block text-[13px] font-semibold">{t(`kind.${k}`)}</span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{t(`kindHint.${k}`)}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="block">
        <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-muted">{t("scopeLabel")}</span>
        <input
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
          placeholder={t("scopePlaceholder")}
        />
        <span className="mt-1 block text-[11.5px] text-muted">{t("scopeHint")}</span>
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-muted">{t("noteLabel")}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
        />
        <span className="mt-1 block text-[11.5px] text-muted">{t("noteHint")}</span>
      </label>

      {error ? <p className="text-[13px] text-red-500">{error}</p> : null}
      {done ? <p className="text-[13px] text-accent">{done}</p> : null}

      <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={grant}>
        {current.kind ? t("update") : t("grant")}
      </button>

      {current.kind ? (
        <div className="space-y-2 border-t border-hairline pt-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
            placeholder={t("revokePlaceholder")}
          />
          <button type="button" className={ADMIN_BUTTON_DANGER} disabled={pending} onClick={revoke}>
            {t("revoke")}
          </button>
          <p className="text-[12px] text-muted">{t("revokeHint")}</p>
        </div>
      ) : null}
    </div>
  );
}
