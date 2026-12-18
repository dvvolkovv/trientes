/**
 * Значки приложения для установки на телефон (слайс GW).
 *
 * Исходник один — `src/app/icon.png` (192×192), тот самый знак, что стоит значком
 * вкладки и в шапке: иконка на рабочем столе обязана быть тем же знаком, что на сайте.
 * Хромированный медальон из `incoming/logo-chrome*` — **другой** знак (сверено глазами
 * 18.12.2026) и сюда не годится.
 *
 * Апскейл 192 → 512 обычно даёт мыло, но знак монохромный: берём его альфу, режем
 * порогом и собираем заново одним цветом — тот же приём, которым слайс AR вырезал знак
 * капчи (`make-captcha-mark.ts`). Края выходят чистыми.
 *
 * Два вида, и путать их нельзя: обычный значок рисуется системой как есть, а maskable
 * Android обрезает под свою форму (круг, капля, квадрат со скруглением) — у него знак
 * вписан в безопасную зону 80 % и лежит на непрозрачном фоне, иначе при обрезке
 * отъедаются рога.
 *
 * Запуск: npx tsx scripts/make-app-icons.ts
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src/app/icon.png");
const OUT = path.join(ROOT, "public/icons");

/** Фон значка: тот же, что `theme_color` манифеста и шапка сайта. */
const BG = { r: 22, g: 22, b: 22, alpha: 1 };
/**
 * Порог яркости: у исходника фон `#161616` сплошной (альфа везде 255), знак белый,
 * поэтому форму задаёт яркость, а не прозрачность — проверено разбором пикселей.
 */
const LUMA_CUTOFF = 128;

/** Белый знак на прозрачном фоне, заданного размера, с чистыми краями. */
async function markAt(size: number): Promise<Buffer> {
  const { data, info } = await sharp(SRC)
    .resize(size, size, { kernel: sharp.kernel.lanczos3, fit: "contain" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += info.channels) {
    const luma = data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1;
    const on = luma >= LUMA_CUTOFF;
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = on ? 255 : 0;
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}

/** Знак на сплошной подложке: доля — сколько стороны занимает сам знак. */
async function iconFile(size: number, share: number, out: string) {
  const inner = Math.round(size * share);
  const mark = await markAt(inner);
  const offset = Math.round((size - inner) / 2);
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: mark, left: offset, top: offset }])
    .png()
    .toFile(path.join(OUT, out));
}

async function main() {
  await mkdir(OUT, { recursive: true });
  // Обычный значок: подложка во всю сторону, скругление добавит сама система.
  await iconFile(192, 1, "icon-192.png");
  await iconFile(512, 1, "icon-512.png");
  // Maskable: Android обрежет края своей формой, поэтому знак в безопасной зоне 80 %.
  await iconFile(512, 0.8, "icon-maskable-512.png");
  console.log("app icons written to public/icons");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
