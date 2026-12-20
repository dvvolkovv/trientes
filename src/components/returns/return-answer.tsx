"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_TILE_CHOICE, adminChoiceLook } from "@/lib/admin-ui";
import { VoiceInput } from "@/components/voice/voice-input";
import { answerReturnRequest } from "@/app/actions/returns";
import { DECISIONS_NEEDING_NOTE, RETURN_DECISIONS, RETURN_NOTE_MAX } from "@/lib/returns/rules";
import type { ReturnDecision } from "@prisma/client";

/**
 * Ответ продавца (слайс HN). «Принять» отменяет чек той же дверью, что касса — и об этом
 * сказано прямо у кнопки: отмена возвращает товар на полку и сторнирует проводки, а деньги
 * платит продавец вне платформы (правило BN).
 *
 * Правило «каким ответам нужны слова» читается из того же модуля, что проверяет сервер:
 * вторая копия в браузере разошлась бы с первой (урок BX).
 */
export function ReturnAnswer({ companyId, requestId }: { companyId: string; requestId: string }) {
  const t = useTranslations("cabinetReturns");
  const [decision, setDecision] = useState<ReturnDecision | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const needsNote = decision ? DECISIONS_NEEDING_NOTE.includes(decision) : false;
  const blocked = !decision ? "pickDecision" : needsNote && note.trim().length < 3 ? "noteRequired" : null;

  function submit() {
    setError(null);
    start(async () => {
      const res = await answerReturnRequest(companyId, requestId, { decision, note });
      if (!res.ok) setError(t(`error.${res.reason}`));
    });
  }

  return (
    <section className="mt-5 rounded-[18px] border border-hairline bg-card p-4">
      <h2 className="text-[14px] font-semibold">{t("answerTitle")}</h2>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {RETURN_DECISIONS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setDecision(key)}
            className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, decision === key).className}`}
          >
            {t(`decision.${key}`)}
          </button>
        ))}
      </div>

      {decision === "ACCEPTED" ? (
        <p className="mt-3 text-[12px] text-muted">{t("acceptNote")}</p>
      ) : null}

      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, RETURN_NOTE_MAX))}
        placeholder={t("notePlaceholder")}
        rows={3}
        className="mt-3 w-full rounded-[14px] border border-hairline bg-card-alt p-3 text-[13px] outline-none focus:border-accent/60"
      />
      <div className="mt-2">
        <VoiceInput value={note} onChange={setNote} disabled={pending} />
      </div>

      <button type="button" onClick={submit} disabled={pending || Boolean(blocked)} className={`${ADMIN_BUTTON} mt-3`}>
        {pending ? t("sending") : t("answerSend")}
      </button>
      {blocked ? <p className="mt-2 text-[11.5px] text-muted">{t(`blocked.${blocked}`)}</p> : null}
      {error ? <p className="mt-2 text-[12px] font-semibold text-destructive">{error}</p> : null}
    </section>
  );
}
