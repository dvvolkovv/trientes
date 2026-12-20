/**
 * Кадр камеры → содержимое QR-кода (слайс HP).
 *
 * Своего декодера QR мы не пишем: `jsqr` лежит в зависимостях с самого начала и до сих
 * пор не звала ни одна строка (разбор ТЗ, раздел 2). Кодировщик — наш (`src/lib/qr.ts`),
 * и читатель проверяется им же: символ рисуется в пиксели и читается обратно (приём
 * BB-2, где кодировщик штрихкода живёт в тесте, — здесь он в проде, а в тесте читатель).
 *
 * Функция чистая над пикселями: ни о видео, ни о React она не знает, поэтому её видно
 * тесту (`tests/qr-scan.test.ts`).
 */
import jsQR from "jsqr";

export type Frame = { data: Uint8ClampedArray; width: number; height: number };

/**
 * Содержимое кода или `null`.
 *
 * Инверсию пробуем обе: код печатают и светлым по тёмному, а стоит это одного прохода.
 * Своей проверки «похоже ли это на наш адрес» тут нет — её делает разбор токена
 * (`src/lib/classes/ticket-scan.ts`), и смешивать чтение пикселей с суждением о смысле
 * значило бы завести два автора одного правила.
 */
export function decodeQrFrame(frame: Frame): string | null {
  const found = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: "attemptBoth" });
  const text = found?.data?.trim();
  return text ? text : null;
}
