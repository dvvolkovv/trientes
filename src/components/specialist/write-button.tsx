"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { writeToSpecialist } from "@/app/actions/specialist-messages";
import { PRO_BODY_CHARS } from "@/lib/specialists/messages";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";

/**
 * «Написать» в карточке специалиста (слайс DB).
 *
 * Вход обязателен: анонимная дверь — дверь без обратного адреса, ответ
 * специалиста некому доставить (дословно решение BQ). Не вошедшему кнопка не
 * врёт и не гаснет, а ведёт на вход с возвратом ровно сюда.
 *
 * Своей страницы «новое сообщение» нет: первое сообщение пишется здесь же, под
 * карточкой, и сразу уводит в нитку — лишний экран между «нашёл» и «написал»
 * теряет человека.
 */
export function SpecialistWriteButton({
  locale,
  username,
  signedIn,
  /** Нитка уже есть — тогда это не «написать», а «открыть разговор». */
  threadId,
}: {
  locale: string;
  username: string;
  signedIn: boolean;
  threadId: string | null;
}) {
  const t = useTranslations("specialist.write");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!signedIn) {
    const next = encodeURIComponent(`/${locale}/pro/${username}`);
    return (
      <Link href={`/${locale}/login?next=${next}`} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="mail" />
        {t("signIn")}
      </Link>
    );
  }

  if (threadId) {
    return (
      <Link href={`/${locale}/cabinet/pro-chats/${threadId}`} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="mail" />
        {t("openThread")}
      </Link>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="mail" />
        {t("open")}
      </button>
    );
  }

  function send() {
    start(async () => {
      const res = await writeToSpecialist(username, body);
      if (res.ok) router.push(`/${locale}/cabinet/pro-chats/${res.threadId}`);
      else setErr(t(`err.${res.reason}`));
    });
  }

  return (
    <div className="space-y-2">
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
      <p className="text-[12px] text-muted">{t("hint")}</p>
    </div>
  );
}
