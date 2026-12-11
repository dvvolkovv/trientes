/**
 * Размеры снимка из его же первых байт (слайс FV).
 *
 * Зачем. Кадр галереи паспорта принимает **форму снимка**: вертикальное фото 990×1646 в
 * окне 4:3 срезало голову и низ (живая жалоба владельца 11 декабря). Чтобы кадр был
 * правильным с первого рендера, а не прыгал после загрузки картинки, форма должна быть
 * известна серверу — значит размеры пишутся при загрузке, рядом с адресом.
 *
 * Обработчика картинок на машине нет (правило BB: `ffprobe` нет, и выдумывать проверку,
 * которой не делаем, нельзя), поэтому разбираем заголовок сами — ровно как `sniffImage`
 * читает тип по первым байтам. Три формата, которые принимает загрузка: JPEG, PNG, WebP.
 *
 * Не разобрали — отвечаем `null`, и это **не сбой**: снимок всё равно загрузится, а кадр
 * останется прежним 4:3 и поправится в браузере. Выдуманные размеры были бы хуже
 * отсутствующих (правило BD «не названо — не ноль»).
 */
export type ImageSize = { w: number; h: number };

function ok(w: number, h: number): ImageSize | null {
  // Нулевая и отрицательная сторона — не размер; потолок защищает от мусора в заголовке.
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  if (w <= 0 || h <= 0 || w > 100_000 || h > 100_000) return null;
  return { w, h };
}

function png(b: Buffer): ImageSize | null {
  if (b.length < 24) return null;
  if (
    b.readUInt32BE(0) !== 0x89504e47 ||
    b.subarray(12, 16).toString("latin1") !== "IHDR"
  )
    return null;
  return ok(b.readUInt32BE(16), b.readUInt32BE(20));
}

function jpeg(b: Buffer): ImageSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1];
    // Маркеры без длины: начало/конец потока и метки рестарта.
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0x01
    ) {
      i += 2;
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    // SOF0..SOF15, кроме DHT (c4), JPG (c8) и DAC (cc) — у них своя начинка.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      if (i + 9 >= b.length) return null;
      return ok(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
    }
    i += 2 + len;
  }
  return null;
}

function webp(b: Buffer): ImageSize | null {
  if (b.length < 30) return null;
  if (
    b.subarray(0, 4).toString("latin1") !== "RIFF" ||
    b.subarray(8, 12).toString("latin1") !== "WEBP"
  )
    return null;
  const chunk = b.subarray(12, 16).toString("latin1");
  if (chunk === "VP8X")
    return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
  if (chunk === "VP8 ") {
    // Ключевой кадр: три байта старта, подпись 0x9d012a, затем две стороны по 14 бит.
    if (b.subarray(23, 26).toString("hex") !== "9d012a") return null;
    return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return ok((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  return null;
}

export function imageSize(bytes: Buffer): ImageSize | null {
  return png(bytes) ?? jpeg(bytes) ?? webp(bytes);
}

/**
 * Форма кадра под этот снимок.
 *
 * Границы — не вкус: ниже 0.68 (чуть выше 2:3) кадр становится колодцем и вытесняет с
 * экрана всё остальное, шире 2:1 — полоской, в которой ничего не разглядеть. Потолок
 * именно 2, а не 16:9: наши же живые кадры баннеров 1320×726 (1.82) шире шестнадцати к
 * девяти, и обрезать их по бокам значило бы чинить одну жалобу и заводить вторую.
 * Снимок за границами обрезается по краям, а не по главному.
 */
export const FRAME_MIN_RATIO = 0.68;
export const FRAME_MAX_RATIO = 2;

export function frameRatio(size: ImageSize | null): number | null {
  if (!size) return null;
  const r = size.w / size.h;
  if (!Number.isFinite(r) || r <= 0) return null;
  return Math.min(FRAME_MAX_RATIO, Math.max(FRAME_MIN_RATIO, r));
}
