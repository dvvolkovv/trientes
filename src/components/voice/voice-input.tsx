"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";
import { appendVoiceBlock } from "@/lib/voice/insert";
import { VOICE_MAX_SECONDS } from "@/lib/voice/rules";
import { getVoiceAlwaysPolish, setVoiceAlwaysPolish } from "@/app/actions/voice";

/**
 * Голосовой ввод с ИИ-правкой (слайс GJ, ТЗ универсального профиля).
 *
 * Путь согласованного прототипа: 🎙 → запись → распознано → «Отредактировать через ИИ»
 * → черновик (со сравнением) → «Вставить». **Отправлять компонент не умеет вовсе** —
 * он наполняет обычное поле ввода, а отправляет человек той кнопкой чата, которая уже
 * есть. Так требование ТЗ «без подтверждения пользователя ничего не отправляется»
 * выполняется по построению, а не обещанием.
 *
 * Нет записи в браузере — кнопки нет вовсе (правило BI). Что умеет браузер, спрашиваем
 * не при отрисовке: сервер этих API не знает, и страница дала бы ошибку гидратации
 * (дефект, пойманный живым прогоном BY).
 *
 * Аудио **никуда не уходит, кроме службы распознавания**: ни на диск, ни в сообщение.
 * Хочет приложить голос — есть отдельная кнопка голосового сообщения (FP).
 */

const subscribeNever = () => () => {};
const hasRecorder = () =>
  typeof window !== "undefined" &&
  typeof window.MediaRecorder !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";

type Stage = "idle" | "recording" | "working" | "raw" | "polished";

export function VoiceInput({
  value,
  onChange,
  disabled,
  allowPolish = true,
  polishStyle = "message",
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  /**
   * Предлагать ли правку ИИ (слайс GL). В студии картинок — нет: там надиктованное идёт
   * заданием модели, а не сообщением человеку, и платить за вторую модель незачем
   * (решение владельца: «голос — существующий transcribe, без polish»).
   */
  allowPolish?: boolean;
  /**
   * Режим правки (слайс HS): у домашнего задания ИИ раскладывает сказанное на шаги —
   * так просит ТЗ. Это параметр той же двери, а не вторая дверь (правило BI).
   */
  polishStyle?: "message" | "steps";
}) {
  const t = useTranslations("voiceInput");
  const canRecord = useSyncExternalStore(subscribeNever, hasRecorder, () => false);

  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [seconds, setSeconds] = useState(0);
  const [raw, setRaw] = useState("");
  const [language, setLanguage] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [compare, setCompare] = useState(false);
  const [always, setAlways] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  // Настройку держим ссылкой: обработчик остановки записи создан один раз, и значение
  // в нём осталось бы тем, каким было при нажатии (та же причина, что в `DictateButton`).
  const alwaysRef = useRef(false);
  alwaysRef.current = always;

  useEffect(() => {
    if (stage !== "recording") return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [stage]);

  // Дольше минуты не пишем: столько обещает экран, и длинная запись дороже и хуже
  // распознаётся. Останавливаем сами, а не отказываем после.
  useEffect(() => {
    if (stage === "recording" && seconds >= VOICE_MAX_SECONDS) stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, stage]);

  useEffect(
    () => () => {
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  if (!canRecord) return null;

  function reset() {
    setStage("idle");
    setRaw("");
    setDraft("");
    setLanguage(null);
    setCompare(false);
    setErr(null);
    setNote(null);
    setSeconds(0);
  }

  async function startRecording() {
    setErr(null);
    setNote(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data);
      };
      rec.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        void transcribe(blob);
      };
      recorder.current = rec;
      setSeconds(0);
      setStage("recording");
      rec.start();
    } catch {
      // Отказ в микрофоне — не сбой: человек передумал (решение FP).
      setStage("idle");
      setErr("no_mic");
    }
  }

  function stopRecording() {
    recorder.current?.stop();
    recorder.current = null;
    setStage("working");
  }

  async function transcribe(blob: Blob) {
    const form = new FormData();
    const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
    form.set("audio", new File([blob], `voice.${ext}`, { type: blob.type || "audio/webm" }));
    try {
      const res = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { text?: string; language?: string | null; error?: string };
      if (!res.ok || !data.text) {
        setStage("idle");
        setErr(data.error ?? "failed");
        return;
      }
      setRaw(data.text);
      setLanguage(data.language ?? null);
      if (!allowPolish) {
        // Правки нет вовсе: распознанное сразу идёт в поле, человек правит руками.
        insert(data.text);
        return;
      }
      if (alwaysRef.current) {
        await polish(data.text, data.language ?? null);
        return;
      }
      setStage("raw");
    } catch {
      setStage("idle");
      setErr("failed");
    }
  }

  async function polish(text: string, lang: string | null) {
    setStage("working");
    setErr(null);
    try {
      const res = await fetch("/api/voice/polish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, language: lang, style: polishStyle }),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        // Правка не удалась — распознанное остаётся, и человек вставляет как есть.
        setStage("raw");
        setErr(data.error ?? "failed");
        return;
      }
      setDraft(data.text);
      setCompare(false);
      setStage("polished");
    } catch {
      setStage("raw");
      setErr("failed");
    }
  }

  function insert(text: string) {
    onChange(appendVoiceBlock(value, text));
    reset();
    setOpen(false);
    setNote("inserted");
  }

  async function toggleAlways(next: boolean) {
    setAlways(next);
    const res = await setVoiceAlwaysPolish(next);
    if (!res.ok) setAlways(!next);
  }

  if (!open) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            reset();
            setOpen(true);
            // Настройку спрашиваем при открытии: она нужна только здесь.
            if (!allowPolish) return;
            void getVoiceAlwaysPolish().then((res) => {
              if (res.ok) setAlways(res.always);
            });
          }}
          className={CARD_ACTION}
        >
          {t("open")}
        </button>
        {note === "inserted" ? <p className="text-[12.5px] text-muted">{t("inserted")}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-[14px] border border-hairline bg-bg-tint p-3">
      <p className="text-[12.5px] text-muted">{t("intro")}</p>

      {stage === "idle" && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={disabled} onClick={() => void startRecording()} className={CARD_ACTION_PRIMARY}>
            {t("record")}
          </button>
          <button type="button" onClick={() => setOpen(false)} className={CARD_ACTION}>
            {t("close")}
          </button>
        </div>
      )}

      {stage === "recording" && (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-accent">{t("listening", { seconds })}</p>
          <button type="button" onClick={stopRecording} className={CARD_ACTION_PRIMARY}>
            {t("stop")}
          </button>
        </div>
      )}

      {stage === "working" && <p className="text-[13px] font-semibold">{t("working")}</p>}

      {stage === "raw" && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-[0.08em] text-muted">{t("rawTitle")}</p>
          <p className="whitespace-pre-wrap break-words text-[14px]">{raw}</p>
          <div className="grid grid-cols-2 gap-2">
            {allowPolish ? (
              <button type="button" onClick={() => void polish(raw, language)} className={CARD_ACTION_PRIMARY}>
                {t("polish")}
              </button>
            ) : null}
            <button type="button" onClick={() => insert(raw)} className={CARD_ACTION}>
              {t("insertRaw")}
            </button>
            <button type="button" onClick={() => void startRecording()} className={CARD_ACTION}>
              {t("again")}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={CARD_ACTION}>
              {t("close")}
            </button>
          </div>
        </div>
      )}

      {stage === "polished" && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-[0.08em] text-muted">{t("draftTitle")}</p>
          <textarea
            value={draft}
            rows={5}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full rounded-[12px] border border-hairline bg-card px-3 py-2 text-base"
          />
          <button
            type="button"
            onClick={() => setCompare((on) => !on)}
            className="text-[12.5px] font-semibold text-accent underline underline-offset-2"
          >
            {compare ? t("hideCompare") : t("showCompare")}
          </button>
          {compare ? (
            <p className="whitespace-pre-wrap break-words rounded-[12px] bg-card p-2 text-[13px] text-muted">
              <span className="font-semibold">{t("wasLabel")} </span>
              {raw}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => insert(draft)} className={CARD_ACTION_PRIMARY}>
              {t("insert")}
            </button>
            <button type="button" onClick={() => void startRecording()} className={CARD_ACTION}>
              {t("again")}
            </button>
          </div>
        </div>
      )}

      {err ? <p className="text-[12.5px] font-semibold text-down">{t(`err.${err}`)}</p> : null}

      {allowPolish ? (
        <label className="flex items-start gap-2 text-[12.5px]">
          <input
            type="checkbox"
            checked={always}
            onChange={(e) => void toggleAlways(e.target.checked)}
            className="mt-[3px] h-4 w-4 shrink-0"
          />
          <span>{t("always")}</span>
        </label>
      ) : null}
      <p className="text-[11.5px] text-muted">{t("promise")}</p>
    </div>
  );
}
