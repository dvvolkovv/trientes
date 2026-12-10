"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { writeToClassStudent } from "@/app/actions/specialist-messages";
import { PRO_BODY_CHARS } from "@/lib/specialists/messages";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * «Написать ученику» в списке группы (слайс FL) — четвёртая дверь нитки «человек ↔
 * человек» и первая, которой разговор начинает преподаватель.
 *
 * Кнопка есть только у назначенного инструктора этого занятия: личная нитка это разговор
 * двух людей, а у студии своя дверь — нитка с магазином (BQ, пометка «по занятию» FI).
 */
export function WriteStudent({
  bookingId,
  locale,
}: {
  bookingId: string;
  locale: string;
}) {
  const t = useTranslations("cabinetClasses.writeStudent");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${ADMIN_BUTTON_SECONDARY} mt-2`}>
        {t("open")}
      </button>
    );
  }

  function send() {
    start(async () => {
      const res = await writeToClassStudent(bookingId, body);
      if (res.ok) router.push(`/${locale}/cabinet/pro-chats/${res.threadId}`);
      else setErr(t(`err.${res.reason}`));
    });
  }

  return (
    <div className="mt-2 space-y-2">
      <textarea
        value={body}
        rows={3}
        maxLength={PRO_BODY_CHARS}
        onChange={(e) => {
          setBody(e.target.value);
          setErr(null);
        }}
        placeholder={t("placeholder")}
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      <p className="text-[11.5px] text-muted">{t("hint")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} onClick={send} className={ADMIN_BUTTON}>
          {t("send")}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
          {t("cancel")}
        </button>
      </div>
      {err ? <p className="text-[12.5px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}
