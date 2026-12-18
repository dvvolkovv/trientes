"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_TILE_CHOICE, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { VoiceInput } from "@/components/voice/voice-input";
import { createSupportTicket } from "@/app/actions/support";
import {
  SUPPORT_TOPICS,
  SUPPORT_BODY_MIN,
  SUPPORT_BODY_MAX,
  SUPPORT_PER_DAY,
  SUPPORT_OPEN_MAX,
} from "@/lib/support/rules";

/**
 * Форма обращения в поддержку (слайс GY).
 *
 * Голос — тот же `VoiceInput`, что в четырёх чатах (GJ): ТЗ просит «текст можно
 * надиктовать», и второй компонент записи разошёлся бы с первым (правило BI). Он
 * наполняет обычное поле, а отправляет человек — подтверждение по построению.
 *
 * Предел суток назван числом до нажатия: исчерпанная квота гасит кнопку **со
 * словами**, а не молча (правило BG).
 */
export function SupportForm({
  locale,
  companies,
  left,
  max,
}: {
  locale: string;
  companies: { id: string; name: string }[];
  left: number;
  max: number;
}) {
  const t = useTranslations("cabinetSupport");
  // Область названа литералом: корневой `useTranslations()` сканер областей не видит,
  // и на урезанном словаре маршрута (слайс GP) строка вышла бы `MISSING_MESSAGE`.
  const tt = useTranslations("support.topic");
  const router = useRouter();
  const [topic, setTopic] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // Остаток берётся с сервера как есть: после отправки страница перерисовывается
  // (`router.refresh()`), и своя поправка «минус один» вычла бы отправленное дважды —
  // живой прогон показал «3 из 5» там, где осталось четыре.
  const quotaLeft = left;
  const ready = topic !== null && body.trim().length >= SUPPORT_BODY_MIN && quotaLeft > 0;
  /**
   * Почему кнопка сейчас тихая — словами. Живой прогон поймал, что без этой строки
   * человек видит погасшую кнопку и не понимает, чего ей не хватает (дефект BG,
   * который проект чинил уже у рассылки, у задач и у заказов поставщику).
   */
  const blocked =
    quotaLeft === 0
      ? t("error.daily_limit", { max: SUPPORT_PER_DAY })
      : topic === null
        ? t("error.topic_invalid")
        : body.trim().length < SUPPORT_BODY_MIN
          ? t("error.body_too_short", { min: SUPPORT_BODY_MIN })
          : null;

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setSent(false);
    const res = await createSupportTicket({
      topic,
      body,
      companyId: companyId || null,
      locale,
    });
    setBusy(false);
    if (!res.ok) {
      setError(
        res.reason === "body_too_short"
          ? t("error.body_too_short", { min: SUPPORT_BODY_MIN })
          : res.reason === "body_too_long"
            ? t("error.body_too_long", { max: SUPPORT_BODY_MAX })
            : res.reason === "daily_limit"
              ? t("error.daily_limit", { max: SUPPORT_PER_DAY })
              : res.reason === "open_limit"
                ? t("error.open_limit", { max: SUPPORT_OPEN_MAX })
                : res.reason === "topic_invalid"
                  ? t("error.topic_invalid")
                  : t("error.failed"),
      );
      return;
    }
    setSent(true);
    setBody("");
    setTopic(null);
    router.refresh();
  }

  return (
    <section className="space-y-4 rounded-[22px] border border-hairline bg-card p-4">
      <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-muted">
        {t("newTitle")}
      </h2>

      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("topicLabel")}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SUPPORT_TOPICS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTopic(key)}
              className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, topic === key).className}`}
            >
              <span className="text-sm font-semibold">{tt(key)}</span>
            </button>
          ))}
        </div>
      </div>

      {companies.length > 0 ? (
        <label className="block space-y-1">
          <span className="text-sm font-semibold">{t("companyLabel")}</span>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-base"
          >
            <option value="">—</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="block space-y-1">
        <span className="text-sm font-semibold">{t("bodyLabel")}</span>
        <textarea
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setSent(false);
          }}
          rows={5}
          maxLength={SUPPORT_BODY_MAX}
          placeholder={t("bodyPlaceholder")}
          className="w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-base"
        />
      </label>

      <VoiceInput value={body} onChange={setBody} disabled={busy} />

      <p className="num text-xs text-muted">{t("quota", { left: quotaLeft, max })}</p>

      <button
        type="button"
        onClick={submit}
        disabled={!ready || busy}
        className={saveButtonClass(ready && !busy)}
      >
        {t("send")}
      </button>

      {blocked && !error && !sent ? (
        <p className="text-xs leading-snug text-muted">{blocked}</p>
      ) : null}
      {error ? <p className="text-sm font-semibold text-down">{error}</p> : null}
      {sent ? <p className="text-sm font-semibold text-up">{t("sent")}</p> : null}
    </section>
  );
}
