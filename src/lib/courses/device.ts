/**
 * Ключ устройства для учёта «числа устройств» (слайс EC, ТЗ — столбец «Видеокурс», строка
 * «Доступ»).
 *
 * Учёт **мягкий, и это сказано словами на экране**: ключ живёт в cookie, очистка данных
 * браузера или другой браузер считаются новым устройством. Это ограничитель для честного
 * человека и сигнал «не делись доступом», а не защита от копирования — честность про силу
 * взята у капчи AR.
 */
import { createHash, randomBytes } from "node:crypto";

export const DEVICE_COOKIE = "course_dev";
export const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

export function newDeviceKey(): string {
  return randomBytes(16).toString("hex");
}

export function isDeviceKey(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
}

/** В базе только sha256: дамп таблицы не должен давать чужое устройство. */
export function hashDeviceKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Ярлык, чтобы человек понимал, что отвязывает. Разбираем грубо и только для глаз: точный
 * разбор `User-Agent` невозможен по построению, а «неизвестное устройство» честнее
 * выдуманной модели телефона.
 */
export function deviceLabel(ua: string | null): string | null {
  if (!ua) return null;
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Mac OS X/i.test(ua)
        ? "macOS"
        : /Windows/i.test(ua)
          ? "Windows"
          : /Linux/i.test(ua)
            ? "Linux"
            : null;
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /OPR\//i.test(ua)
      ? "Opera"
      : /Chrome\//i.test(ua)
        ? "Chrome"
        : /Firefox\//i.test(ua)
          ? "Firefox"
          : /Safari\//i.test(ua)
            ? "Safari"
            : null;
  const parts = [browser, os].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}
