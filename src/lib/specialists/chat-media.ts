/**
 * Вложения и точка на карте в переписке «человек ↔ специалист» (слайс FP).
 *
 * ТЗ специалиста просит «полноценный мессенджер: текст, голосовые сообщения, фото,
 * видео, файлы и документы, геолокация». Вложение приписано **сообщению нитки**, а
 * не «чату заказа»: нитка одна на пару (`@@unique`), в ней живут и шаги заказа (DE),
 * и пометки занятий (FK), и обычный разговор — правило «тут файл можно, тут нельзя»
 * человеку необъяснимо, а в коде это был бы второй набор проверок.
 *
 * Модуль **чистый**: ни Prisma, ни узловых импортов — его читает браузер (форма
 * отправки). Правило уже стоило проекту упавшей сборки в AY.
 *
 * **Видео тут нет честно, и это дословно решение DE:** приватную отдачу делает
 * Node-процесс, он отдаёт файл целиком, без `Range`, — перемотка рвётся, а тридцать
 * мегабайт на запрос держат веб с потолком 1 ГБ; nginx приватного пути не знает по
 * построению.
 */

export const PRO_ATTACH_PER_MESSAGE = 4;
/** Фото и документ: тот же потолок, что у вложений дел (AO) и снимков заказа (DE). */
export const PRO_ATTACH_MAX_BYTES = 8 * 1024 * 1024;
/** Голосовое: минут пять речи в opus. Длительность не проверяем — `ffprobe` нет (BB). */
export const PRO_VOICE_MAX_BYTES = 6 * 1024 * 1024;
/** Сколько файлов в сутки на человека: разговор, а не хранилище (приём DN). */
export const PRO_ATTACH_DAILY = 40;
export const PRO_GEO_LABEL_CHARS = 120;

export type ProAttachKind = "photo" | "file" | "voice";

/**
 * Что это за вложение по его типу. Виды нужны не для оформления, а для показа:
 * картинку рисуем на месте, голос даём проигрывателю, документ — ссылкой (отрисовать
 * pdf нечем).
 */
const MIME: Record<string, { ext: string; kind: ProAttachKind }> = {
  "image/png": { ext: "png", kind: "photo" },
  "image/jpeg": { ext: "jpg", kind: "photo" },
  "image/webp": { ext: "webp", kind: "photo" },
  "application/pdf": { ext: "pdf", kind: "file" },
  // Аудио своей таблицей: расширять общий белый список `extForMime` (AO) нельзя — он
  // служит вложениям дел, накладным поставки (BI) и досье (DF), и аудио там не нужно
  // никому. Формат даёт устройство: Chrome пишет webm/opus, Safari — mp4.
  "audio/webm": { ext: "webm", kind: "voice" },
  "audio/ogg": { ext: "ogg", kind: "voice" },
  "audio/mp4": { ext: "m4a", kind: "voice" },
  "audio/mpeg": { ext: "mp3", kind: "voice" },
};

export function chatMediaExt(mime: string): string | null {
  return MIME[mime]?.ext ?? null;
}

export function chatMediaKind(mime: string): ProAttachKind | null {
  return MIME[mime]?.kind ?? null;
}

const NAME_RE = /^[0-9a-f]{24}\.(png|jpg|webp|pdf|webm|ogg|m4a|mp3)$/;

/**
 * Имя придумываем мы (24 hex + расширение), и это **единственная** защита пути
 * склейки: маршрут отдачи собирает путь из него (дословно правило AO).
 */
export function isSafeChatMediaName(name: string): boolean {
  return NAME_RE.test(name);
}

export function chatMediaUrl(messageId: string, name: string): string {
  return `/api/pro-chat-file/${messageId}/${name}`;
}

export type ProAttachment = {
  name: string;
  filename: string;
  size: number;
  mime: string;
  kind: ProAttachKind;
  at: string;
};

/** Имя, которое дал человек, показываем — значит, чистим от разметки. */
function cleanFilename(raw: string): string {
  return raw.replace(/[<>"'`\\/]/g, "").trim().slice(0, 120) || "file";
}

/** Колонка JSONB: читаем терпимо, мусор отбрасываем (правило чтения AO). */
export function parseProAttachments(value: unknown): ProAttachment[] {
  if (!Array.isArray(value)) return [];
  const out: ProAttachment[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    const mime = typeof r.mime === "string" ? r.mime : "";
    const kind = chatMediaKind(mime);
    if (!isSafeChatMediaName(name) || !kind) continue;
    out.push({
      name,
      filename: cleanFilename(typeof r.filename === "string" ? r.filename : name),
      size: typeof r.size === "number" && Number.isFinite(r.size) ? Math.max(0, Math.round(r.size)) : 0,
      mime,
      kind,
      at: typeof r.at === "string" ? r.at : "",
    });
    if (out.length === PRO_ATTACH_PER_MESSAGE) break;
  }
  return out;
}

/**
 * Что в этих байтах — по **первым байтам**, а не по заявленному типу: файл потом
 * отдаёт маршрут по расширению, которое придумали мы, и доверять в этом вопросе
 * браузеру нельзя (правило BB). `svg` в список не входит вовсе — это исполняемая
 * разметка с нашего же домена, то есть хранимый XSS.
 */
export function sniffChatMedia(head: Uint8Array): { ext: string; mime: string; kind: ProAttachKind } | null {
  const at = (i: number) => head[i] ?? -1;
  const ascii = (i: number, s: string) => s.split("").every((c, k) => at(i + k) === c.charCodeAt(0));

  if (ascii(0, "\x89PNG\r\n\x1a\n")) return { ext: "png", mime: "image/png", kind: "photo" };
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { ext: "jpg", mime: "image/jpeg", kind: "photo" };
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return { ext: "webp", mime: "image/webp", kind: "photo" };
  if (ascii(0, "%PDF-")) return { ext: "pdf", mime: "application/pdf", kind: "file" };
  // Matroska (им же обёрнут webm/opus) — та же магия у видео и у звука, поэтому
  // контейнер мы принимаем только как голосовое: видео в слайсе нет вовсе, а
  // проигрыватель звука покажет дорожку и у файла с картинкой внутри.
  if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3) {
    return { ext: "webm", mime: "audio/webm", kind: "voice" };
  }
  if (ascii(0, "OggS")) return { ext: "ogg", mime: "audio/ogg", kind: "voice" };
  if (ascii(4, "ftyp")) return { ext: "m4a", mime: "audio/mp4", kind: "voice" };
  if (ascii(0, "ID3") || (at(0) === 0xff && (at(1) & 0xe0) === 0xe0)) {
    return { ext: "mp3", mime: "audio/mpeg", kind: "voice" };
  }
  return null;
}

/** Предел размера зависит от вида: голос длинный, но лёгкий; снимок наоборот. */
export function chatMediaLimit(kind: ProAttachKind): number {
  return kind === "voice" ? PRO_VOICE_MAX_BYTES : PRO_ATTACH_MAX_BYTES;
}

export type ProGeo = { lat: number; lon: number; label: string | null };

/**
 * Точка на карте. (0,0) точкой не считается — это незаполненная форма, а не
 * Атлантика (то же правило, что у координат точки приёма и места материала).
 */
export function parseProGeo(latRaw: unknown, lonRaw: unknown, labelRaw: unknown): ProGeo | null {
  const lat = typeof latRaw === "number" ? latRaw : Number(latRaw);
  const lon = typeof lonRaw === "number" ? lonRaw : Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (Math.abs(lat) < 1e-7 && Math.abs(lon) < 1e-7) return null;
  const label = typeof labelRaw === "string" ? labelRaw.trim().slice(0, PRO_GEO_LABEL_CHARS) : "";
  return { lat, lon, label: label || null };
}

/**
 * Сообщение из одного вложения законно: файл сам по себе высказывание, и требовать
 * к нему подпись значило бы заставлять человека писать «вот фото». Текст обязателен
 * только когда нет ни вложения, ни точки.
 */
export function bodyRequired(ctx: { attachments: number; geo: boolean }): boolean {
  return ctx.attachments === 0 && !ctx.geo;
}
