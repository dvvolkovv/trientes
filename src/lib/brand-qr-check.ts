/**
 * Автопроверка читаемости фирменного кода (ТЗ: «система сама сканирует код»).
 *
 * Проверяем **независимым декодером** (`jsqr`), а не глазом и не правилом «логотип не
 * больше стольких процентов»: доля — это оценка, а чтение — факт. Картинка символа
 * собирается из модулей, а не растеризуется из SVG: своего обработчика картинок на
 * машине нет (правило BB), а камере всё равно, кто нарисовал пиксели. Цвет при этом
 * учитывается — модули кладутся серым по яркости цвета, как их увидит бинаризатор
 * камеры; поэтому светлый цвет здесь действительно не читается, а не «проходит,
 * потому что мы рисуем чёрным».
 *
 * Модуль серверный: декодер в браузере ни к чему, а решение принимает дверь записи.
 */
import jsQR from "jsqr";
import { encodeQr } from "@/lib/qr";
import { QUIET_ZONE } from "@/lib/qr-draw";
import { type BrandQr, LOGO_SIZES, inLogo, levelFor, logoBox, luminance } from "@/lib/brand-qr";

/** Пикселей на модуль: столько же, сколько в посимвольных тестах кодировщика. */
const SCALE = 6;

/** Читает ли независимый декодер код этого текста с этим фирменным видом. */
export function brandQrReadable(text: string, brand: BrandQr): boolean {
  let q;
  try {
    q = encodeQr(text, levelFor(brand));
  } catch {
    return false;
  }
  const box = brand.logoUrl ? logoBox(q.size, LOGO_SIZES[brand.logoSize]) : null;
  const side = (q.size + QUIET_ZONE * 2) * SCALE;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  // 0…255 по относительной яркости: так цвет модулей попадает в проверку
  const tone = Math.round(Math.min(255, Math.max(0, luminance(brand.color) * 255)));
  for (let y = 0; y < q.size; y++)
    for (let x = 0; x < q.size; x++) {
      if (!q.modules[y]![x] || (box && inLogo(x, y, box))) continue;
      for (let dy = 0; dy < SCALE; dy++)
        for (let dx = 0; dx < SCALE; dx++) {
          const i = (((y + QUIET_ZONE) * SCALE + dy) * side + (x + QUIET_ZONE) * SCALE + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = tone;
        }
    }
  return jsQR(data, side, side)?.data === text;
}

/**
 * Образцы ссылок, которые предприятие показывает кодом: билет занятия, карточка
 * абонемента, копия чека, паспорт товара и витрина. Длина у них разная, а вместимость
 * уровня H невелика — проверять надо по самым длинным, иначе настройка пройдёт на
 * короткой ссылке и откажет на билете.
 */
export function brandQrSamples(origin: string): string[] {
  const token = "a".repeat(32); // base64url от 24 байт — столько в билете, абонементе и чеке
  const long = "zh-CN"; // самая длинная локаль
  return [
    `${origin}/${long}/ticket/${token}`,
    `${origin}/${long}/receipt/${token}`,
    `${origin}/${long}/pass/${token}`,
    `${origin}/${long}/product/${"p".repeat(40)}`,
  ];
}

/** Читается ли фирменный вид на всех образцах; первый непрочитанный — он и назван. */
export function brandQrReadableEverywhere(brand: BrandQr, origin: string): { ok: boolean; failed?: string } {
  for (const sample of brandQrSamples(origin)) if (!brandQrReadable(sample, brand)) return { ok: false, failed: sample };
  return { ok: true };
}
