"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { writeToClassInstructor } from "@/app/actions/specialist-messages";
import { PRO_BODY_CHARS } from "@/lib/specialists/messages";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";

/**
 * «Написать преподавателю» в кабинете записи (слайс FK, решение D2).
 *
 * Кнопка стоит там, где человек находится, и только у записи с названным именем: без двух
 * согласий (DD) её нет вовсе, а для вопросов к студии есть своя дверь (FI). На билете её
 * нет намеренно — билет предъявитель (DI, CK), и кнопка обманывала бы того, кому его
 * переслали.
 */
export function WriteInstructor({
  bookingId,
  instructorName,
  locale,
}: {
  bookingId: string;
  instructorName: string;
  locale: string;
}) {
  const t = useTranslations("classes.writeTeacher");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION}>
        {t("open")}
      </button>
    );
  }

  function send() {
    start(async () => {
      const res = await writeToClassInstructor(bookingId, body);
      if (res.ok) router.push(`/${locale}/cabinet/pro-chats/${res.threadId}`);
      else setErr(t(`err.${res.reason}`));
    });
  }

  return (
    <div className="space-y-2 sm:col-span-2">
      <textarea
        value={body}
        rows={4}
        maxLength={PRO_BODY_CHARS}
        onChange={(e) => {
          setBody(e.target.value);
          setErr(null);
        }}
        placeholder={t("placeholder")}
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} onClick={send} className={CARD_ACTION_PRIMARY}>
          {t("send")}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={CARD_ACTION}>
          {t("cancel")}
        </button>
      </div>
      <p className="text-[12px] text-muted">{t("hint", { name: instructorName })}</p>
    </div>
  );
}
