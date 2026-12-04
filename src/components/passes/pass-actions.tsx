"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelPass, markPassVisit, reissuePassCode, revertPassVisit } from "@/app/actions/passes";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

const FIELD = "w-full rounded-md border border-hairline bg-card px-3 py-2 text-sm";

/**
 * Отметить посещение — главное действие сотрудника у входа: он навёл камеру на QR с
 * экрана человека, попал на страницу-предъявитель и нажимает одну кнопку. Это не вторая
 * дверь к состоянию: правило одно (`markAllowed`), и экран с действием читают его вместе.
 *
 * Кнопка не гаснет молча: отказ приходит словом — «истёк», «исчерпан», «уже отмечено N
 * минут назад» (правило BG).
 */
export function MarkVisit({
  passId,
  blocked,
  used,
}: {
  passId: string;
  blocked?: string | null;
  /**
   * Сколько посещений засчитано сейчас. Служит ключом состояния: после отмены посещения
   * число меняется, и подтверждение «засчитано · осталось 9» гаснет само — иначе оно
   * висит рядом с карточкой, где уже «осталось 10», и спорит с ней (живой прогон DJ).
   */
  used?: number;
}) {
  const t = useTranslations("passes.mark");
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState(used);
  const [pending, start] = useTransition();

  if (blocked) return <p className="text-[13px] font-semibold text-muted">{t(`blocked.${blocked}`)}</p>;
  // Данные обновились — прежнее подтверждение больше не про них.
  if (done !== null && shownFor !== used) {
    setShownFor(used);
    setDone(null);
  }

  return (
    <div className="space-y-2">
      <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("note")} />
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await markPassVisit({ passId, note });
            if (r.ok) {
              setShownFor(r.usedVisits);
              setDone(r.left === null ? t("doneUnlimited") : t("doneLeft", { left: r.left }));
              router.refresh();
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {done ? <p className="text-[13px] font-semibold text-up">{done}</p> : null}
      {error ? <p className="text-[13px] font-semibold text-down">{t(`error.${error}`)}</p> : null}
    </div>
  );
}

/** Отмена посещения — встречная пометка с причиной, а не удаление строки. */
export function RevertVisit({ visitId }: { visitId: string }) {
  const t = useTranslations("passes.revert");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!asking) {
    return (
      <button type="button" className="text-[12px] text-muted underline" onClick={() => setAsking(true)}>
        {t("open")}
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <input className={FIELD} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reason")} />
      <button
        type="button"
        className={ADMIN_BUTTON_SECONDARY}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await revertPassVisit({ visitId, reason });
            if (r.ok) {
              setAsking(false);
              router.refresh();
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`error.${error}`)}</p> : null}
    </div>
  );
}

/** Повторная отправка письма: выдаёт **новый** код и гасит прежний. */
export function ReissueCode({ companyId, passId, locale, email }: { companyId: string; passId: string; locale: string; email: string | null }) {
  const t = useTranslations("cabinetPasses.reissue");
  const router = useRouter();
  const [to, setTo] = useState(email ?? "");
  const [code, setCode] = useState<string | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-2">
      <input className={FIELD} value={to} onChange={(e) => setTo(e.target.value)} placeholder={t("email")} inputMode="email" />
      <button
        type="button"
        className={ADMIN_BUTTON_SECONDARY}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await reissuePassCode(companyId, passId, locale, to);
            if (r.ok) {
              setCode(r.code);
              setEmailed(r.emailed);
              router.refresh();
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {code ? (
        <div className="space-y-1 rounded-md border border-accent/40 p-2">
          <p className="num text-[15px] tracking-[0.12em]">{code}</p>
          <p className="text-[12px] text-muted">{emailed ? t("emailSent", { email: to }) : t("emailNotSent")}</p>
          <p className="text-[12px] text-muted">{t("replaced")}</p>
        </div>
      ) : null}
      {error ? <p className="text-[12px] text-down">{t(`error.${error}`)}</p> : null}
    </div>
  );
}

/** Отмена абонемента продавцом: причину видит покупатель (прецедент отмены чека CK). */
export function CancelPass({ companyId, passId }: { companyId: string; passId: string }) {
  const t = useTranslations("cabinetPasses.cancel");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!asking) {
    return (
      <button type="button" className={ADMIN_BUTTON_DANGER} onClick={() => setAsking(true)}>
        {t("open")}
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <input className={FIELD} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reason")} />
      <button
        type="button"
        className={ADMIN_BUTTON_DANGER}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await cancelPass({ companyId, passId, reason });
            if (r.ok) {
              router.refresh();
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
