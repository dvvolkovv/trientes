"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { decideWriteOffAction } from "@/app/actions/write-offs";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";

/**
 * Решение по акту (слайс JQ): утвердить — товар списан окончательно; отклонить — товар
 * вернулся на то же место. Причина отказа обязательна: её читает автор акта.
 */
export function WriteOffDecision({ companyId, writeOffId, sole }: { companyId: string; writeOffId: string; sole: boolean }) {
  const t = useTranslations("writeOffs");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const decide = (approve: boolean) =>
    start(async () => {
      setError(null);
      const r = await decideWriteOffAction(companyId, writeOffId, { approve, note });
      if (!r.ok) {
        setError(t.has(`error.${r.reason}`) ? t(`error.${r.reason}`) : t("error.failed"));
        return;
      }
      router.refresh();
    });

  return (
    <div className="border border-hairline rounded-lg p-3 space-y-3">
      {sole ? <p className="text-[13px] text-muted">{t("soleHint")}</p> : null}
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("decisionNote")}</span>
        <textarea
          className="w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm min-h-20"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="flex flex-col md:flex-row gap-2">
        <button type="button" className={`${ADMIN_BUTTON} md:w-auto`} disabled={pending} onClick={() => decide(true)}>
          {t("approve")}
        </button>
        <button
          type="button"
          className={`${ADMIN_BUTTON_DANGER} md:w-auto`}
          disabled={pending || note.trim().length < 3}
          onClick={() => decide(false)}
        >
          {t("reject")}
        </button>
      </div>
      {note.trim().length < 3 ? <p className="text-[12px] text-muted">{t("rejectNeedsNote")}</p> : null}
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}
