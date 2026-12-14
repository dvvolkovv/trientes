"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";
import { PRO_BODY_CHARS } from "@/lib/specialists/messages";
import {
  PRO_ATTACH_PER_MESSAGE,
  chatMediaLimit,
  sniffChatMedia,
  type ProAttachKind,
} from "@/lib/specialists/chat-media";
import { sendProGeo } from "@/app/actions/specialist-messages";
import { VoiceInput } from "@/components/voice/voice-input";

type Picked = { file: File; kind: ProAttachKind; url: string | null };

const subscribeNever = () => () => {};
const hasRecorder = () =>
  typeof window !== "undefined" &&
  typeof window.MediaRecorder !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";
const hasGeo = () =>
  typeof navigator !== "undefined" && typeof navigator.geolocation?.getCurrentPosition === "function";

/**
 * Поле отправки разговора (слайс FP): текст, фото, документ, голосовое, точка на карте.
 *
 * Двери две, и обе зовут одно ядро (`postProReply`): файлы уходят маршрутом
 * `POST /api/pro-chat/send`, текст и точка — серверными действиями. Вложения действие
 * не принимает вовсе: список имён из браузера означал бы «припиши вот эти файлы»
 * (дыра BA).
 *
 * **Звонков тут нет честно:** вебсокетов в проекте нет ни одного (решение BP), а без
 * своего TURN часть соединений не состоится — кнопка «позвонить», которая иногда не
 * звонит, хуже её отсутствия (правило BI).
 */
export function ChatComposer({
  threadId,
  onSent,
  disabled,
}: {
  threadId: string;
  onSent: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations("proChats");
  const [body, setBody] = useState("");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Что умеет браузер, спрашиваем **не при отрисовке**: сервер этих API не знает, и
  // первая же страница дала бы ошибку гидратации (дефект, пойманный живым прогоном BY).
  // Приём тот же, которым навигатор спрашивает синтез речи.
  const canRecord = useSyncExternalStore(subscribeNever, hasRecorder, () => false);
  const canGeo = useSyncExternalStore(subscribeNever, hasGeo, () => false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const photoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  // Предпросмотр снимка держит адрес объекта — отпускаем его вместе с компонентом.
  useEffect(
    () => () => {
      for (const p of picked) if (p.url) URL.revokeObjectURL(p.url);
    },
    [picked],
  );

  async function add(files: File[]) {
    const room = PRO_ATTACH_PER_MESSAGE - picked.length;
    if (files.length > room) {
      // Пачка, не влезающая в потолок, отвергается **до** загрузки: принять половину и
      // промолчать о второй — молчаливая потеря файлов (находка живого прогона CE).
      setErr(t("err.too_many"));
      return;
    }
    const next: Picked[] = [];
    for (const file of files) {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const sniffed = sniffChatMedia(head);
      if (!sniffed) {
        setErr(t("err.bad_type"));
        return;
      }
      if (file.size > chatMediaLimit(sniffed.kind)) {
        setErr(t("err.too_large"));
        return;
      }
      next.push({
        file,
        kind: sniffed.kind,
        url: sniffed.kind === "photo" ? URL.createObjectURL(file) : null,
      });
    }
    setErr(null);
    setPicked((prev) => [...prev, ...next]);
  }

  function drop(index: number) {
    setPicked((prev) => {
      const gone = prev[index];
      if (gone?.url) URL.revokeObjectURL(gone.url);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks.current = [];
      // Формат выбирает устройство: Chrome пишет webm/opus, Safari — mp4. Своего
      // кодека мы не навязываем — тип всё равно проверяется по первым байтам.
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data);
      };
      rec.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        const ext = (rec.mimeType || "").includes("mp4") ? "m4a" : "webm";
        void add([new File([blob], `voice.${ext}`, { type: blob.type })]);
      };
      recorder.current = rec;
      setSeconds(0);
      setRecording(true);
      rec.start();
    } catch {
      // Отказ в микрофоне — не сбой: человек передумал, и кнопка остаётся на месте.
      setRecording(false);
      setErr(t("err.no_mic"));
    }
  }

  function stopRecording() {
    recorder.current?.stop();
    recorder.current = null;
    setRecording(false);
  }

  async function send() {
    if (busy) return;
    if (picked.length === 0 && !body.trim()) {
      setErr(t("err.body_required"));
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("threadId", threadId);
      form.set("body", body);
      for (const p of picked) form.append("file", p.file);
      const res = await fetch("/api/pro-chat/send", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErr(t(`err.${data.error ?? "failed"}`));
        return;
      }
      for (const p of picked) if (p.url) URL.revokeObjectURL(p.url);
      setPicked([]);
      setBody("");
      setErr(null);
      onSent();
    } finally {
      setBusy(false);
    }
  }

  function sendPlace() {
    if (busy) return;
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const res = await sendProGeo(threadId, pos.coords.latitude, pos.coords.longitude, body.trim());
        setBusy(false);
        if (res.ok) {
          setBody("");
          setErr(null);
          onSent();
        } else {
          setErr(t(`err.${res.reason}`));
        }
      },
      () => {
        setBusy(false);
        // Отказ в геолокации — честная строка, а не поломка (дословно решение DS).
        setErr(t("err.no_geo"));
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  const stop = busy || disabled;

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

      <VoiceInput value={body} onChange={setBody} disabled={stop} />

      {picked.length > 0 && (
        <ul className="space-y-2">
          {picked.map((p, i) => (
            <li key={`${p.file.name}-${i}`} className="flex items-center gap-2">
              {p.url ? (
                <img src={p.url} alt="" className="h-12 w-12 rounded-[10px] object-cover" />
              ) : (
                <span aria-hidden className="text-[20px]">
                  {p.kind === "voice" ? "🎙" : "📄"}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-[13px]">
                {p.kind === "voice" ? t("voiceNote") : p.file.name}
              </span>
              <button type="button" onClick={() => drop(i)} className="shrink-0 text-[13px] font-semibold text-down">
                {t("removeFile")}
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={photoInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        onChange={(e) => {
          void add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        multiple
        hidden
        onChange={(e) => {
          void add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />

      {/* Сетка в два столбца **с телефона**: четыре кнопки друг под другом съедают
          экран, и это та же жалоба, что закрыл слайс CV у ряда действий карточки. */}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={stop} onClick={() => photoInput.current?.click()} className={CARD_ACTION}>
          {t("addPhoto")}
        </button>
        <button type="button" disabled={stop} onClick={() => fileInput.current?.click()} className={CARD_ACTION}>
          {t("addFile")}
        </button>
        {/* Нет записи в браузере или нет геолокации — кнопки нет вовсе: кнопка, за
            которой ничего не произойдёт, хуже её отсутствия (правило BI). */}
        {canRecord &&
          (recording ? (
            <button type="button" onClick={stopRecording} className={CARD_ACTION}>
              {t("stopRecording", { seconds })}
            </button>
          ) : (
            <button type="button" disabled={stop} onClick={() => void startRecording()} className={CARD_ACTION}>
              {t("recordVoice")}
            </button>
          ))}
        {canGeo && (
          <button type="button" disabled={stop} onClick={sendPlace} className={CARD_ACTION}>
            {t("sendPlace")}
          </button>
        )}
      </div>

      <button type="button" disabled={stop} onClick={() => void send()} className={CARD_ACTION_PRIMARY}>
        {t("send")}
      </button>

      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
    </div>
  );
}
