/**
 * Фирменный QR как пути SVG. Чистый модуль: рисование отделено и от React, и от
 * проверки читаемости (`brand-qr-check.ts` тянет декодер, которому в браузере делать
 * нечего).
 *
 * Тело и угловые квадраты — **разные пути**, потому что их красят разными цветами;
 * модули под логотипом в путь не идут вовсе, а не закрываются белым прямоугольником
 * сверху: при печати и при повороте экрана наложение даёт серую кайму, которую сканер
 * читает как модули.
 */
import { encodeQr } from "@/lib/qr";
import { QUIET_ZONE } from "@/lib/qr-draw";
import { type BrandQr, LOGO_SIZES, inCorner, inLogo, levelFor, logoBox } from "@/lib/brand-qr";

export interface BrandQrDrawing {
  /** Сторона вместе со светлым полем, в модулях. */
  side: number;
  /** Тёмные модули тела символа. */
  body: string;
  /** Тёмные модули трёх угловых квадратов; пусто — своего цвета углов нет. */
  corners: string;
  /** Белая подложка и место логотипа в координатах рисунка; `null` — логотипа нет. */
  logo: { x: number; y: number; side: number; pad: number } | null;
  version: number;
  level: "M" | "H";
}

/** Тёмные модули строками: подряд идущие становятся одним прямоугольником. */
function pathOf(cells: (x: number, y: number) => boolean, size: number): string {
  const parts: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; ) {
      if (!cells(x, y)) {
        x++;
        continue;
      }
      let end = x;
      while (end < size && cells(end, y)) end++;
      parts.push(`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return parts.join("");
}

/**
 * Символ текста фирменным видом; `null` — текст, который символ не вмещает (на уровне
 * H это 119 байт). Тогда не рисуется ничего, а ссылка рядом остаётся: символ части
 * ссылки — это ссылка в другое место.
 */
export function brandQrDrawing(text: string, brand: BrandQr): BrandQrDrawing | null {
  let q;
  try {
    q = encodeQr(text, levelFor(brand));
  } catch {
    return null;
  }
  const size = q.size;
  const box = brand.logoUrl ? logoBox(size, LOGO_SIZES[brand.logoSize]) : null;
  const dark = (x: number, y: number) => q.modules[y]![x]! && !(box && inLogo(x, y, box));
  const splitCorners = brand.cornerColor !== null;
  const body = pathOf((x, y) => dark(x, y) && !(splitCorners && inCorner(x, y, size)), size);
  const corners = splitCorners ? pathOf((x, y) => dark(x, y) && inCorner(x, y, size), size) : "";
  return {
    side: size + QUIET_ZONE * 2,
    body,
    corners,
    logo: box ? { x: box.from + QUIET_ZONE, y: box.from + QUIET_ZONE, side: box.side, pad: 0.5 } : null,
    version: q.version,
    level: q.level,
  };
}
