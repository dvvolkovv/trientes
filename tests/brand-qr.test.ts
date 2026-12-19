import { describe, expect, it } from "vitest";
import {
  BRAND_QR_PLAIN,
  LOGO_SIZES,
  MIN_QR_CONTRAST,
  brandQrOf,
  contrastWithWhite,
  inCorner,
  inLogo,
  isBranded,
  levelFor,
  type BrandQrRow,
  logoBox,
  normalizeHex,
  parseBrandQr,
} from "@/lib/brand-qr";
import { brandQrDrawing } from "@/lib/brand-qr-draw";
import { brandQrReadable, brandQrReadableEverywhere, brandQrSamples } from "@/lib/brand-qr-check";
import { encodeQr } from "@/lib/qr";

const row = (over: Partial<BrandQrRow> = {}): BrandQrRow => ({
  qrColor: null,
  qrCornerColor: null,
  qrLogoUrl: null,
  qrLogoSource: null,
  qrLogoSize: null,
  qrCaption: null,
  logoUrl: null,
  ...over,
});

describe("цвет и контраст", () => {
  it("запись цвета приводится к #rrggbb; не цвет — null", () => {
    expect(normalizeHex("#1A2B6D")).toBe("#1a2b6d");
    expect(normalizeHex("123")).toBe("#112233");
    expect(normalizeHex("")).toBeNull();
    expect(normalizeHex("rgb(0,0,0)")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
  });
  it("контраст с белым: чёрный 21, белый 1", () => {
    expect(Math.round(contrastWithWhite("#000000"))).toBe(21);
    expect(Math.round(contrastWithWhite("#ffffff"))).toBe(1);
  });
  it("светлый цвет отвергается по имени, а не подменяется чёрным", () => {
    const r = parseBrandQr({ color: "#ff6a00" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("color_too_light");
    expect(contrastWithWhite("#ff6a00")).toBeLessThan(MIN_QR_CONTRAST);
  });
  it("тёмный фирменный цвет принимается", () => {
    const r = parseBrandQr({ color: "#1a2b6d", caption: "  Сканируй  в   Trientes " });
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.value.color, r.value.caption]).toEqual(["#1a2b6d", "Сканируй в Trientes"]);
  });
  it("каждый отказ назван своим кодом", () => {
    const cases: [Parameters<typeof parseBrandQr>[0], string][] = [
      [{ color: "nope" }, "color_invalid"],
      [{ color: "#ffeecc" }, "color_too_light"],
      [{ cornerColor: "nope" }, "corner_invalid"],
      [{ cornerColor: "#ffeecc" }, "corner_too_light"],
      [{ logoSize: "huge" }, "logo_size_invalid"],
      [{ caption: "я".repeat(61) }, "caption_too_long"],
    ];
    for (const [input, reason] of cases) {
      const r = parseBrandQr(input);
      expect(r.ok, reason).toBe(false);
      if (!r.ok) expect(r.reason).toBe(reason);
    }
  });
});

describe("настройка строки предприятия", () => {
  it("пустая строка — обычный код, а не фирменный", () => {
    expect(brandQrOf(row())).toEqual(BRAND_QR_PLAIN);
    expect(brandQrOf(null)).toEqual(BRAND_QR_PLAIN);
    expect(isBranded(BRAND_QR_PLAIN)).toBe(false);
  });
  it("логотип свой сильнее логотипа карточки", () => {
    expect(brandQrOf(row({ qrLogoSource: "own", qrLogoUrl: "/uploads/a.png", logoUrl: "/uploads/b.png" })).logoUrl).toBe("/uploads/a.png");
    expect(brandQrOf(row({ qrLogoSource: "company", qrCaption: "Студия", logoUrl: "/uploads/b.png" })).logoUrl).toBe("/uploads/b.png");
    // свой знак загружен, но выбран логотип карточки — показывается карточка
    expect(brandQrOf(row({ qrLogoSource: "company", qrLogoUrl: "/uploads/a.png", logoUrl: "/uploads/b.png" })).logoUrl).toBe("/uploads/b.png");
  });
  it("снятый источник знака снимает и сам знак: иначе «вид убран» оставляло бы логотип", () => {
    // живой прогон HD: clearBrandQr забыл колонку источника, и код оставался уровня H
    const cleared = row({ qrLogoUrl: "/uploads/a.png", logoUrl: "/uploads/b.png", qrLogoSource: null });
    expect(brandQrOf(cleared)).toEqual(BRAND_QR_PLAIN);
    expect(levelFor(brandQrOf(cleared))).toBe("M");
  });
  it("негодная запись читается как «настройки нет», а не врёт о виде", () => {
    expect(brandQrOf(row({ qrColor: "#ffffff", qrCaption: "x" }))).toEqual(BRAND_QR_PLAIN);
  });
  it("уровень коррекции: с логотипом H, без него M", () => {
    expect(levelFor(BRAND_QR_PLAIN)).toBe("M");
    expect(levelFor({ ...BRAND_QR_PLAIN, logoUrl: "/x.png" })).toBe("H");
  });
});

describe("место логотипа и углов", () => {
  it("квадрат логотипа занимает заявленную долю площади", () => {
    const size = encodeQr("x".repeat(60), "H").size;
    for (const share of Object.values(LOGO_SIZES)) {
      const box = logoBox(size, share);
      const got = (box.side * box.side) / (size * size);
      expect(Math.abs(got - share)).toBeLessThan(0.02);
      expect(inLogo(size >> 1, size >> 1, box)).toBe(true);
      expect(inLogo(0, 0, box)).toBe(false);
    }
  });
  it("угловые квадраты — три, четвёртого угла у символа нет", () => {
    const size = 33;
    expect([inCorner(0, 0, size), inCorner(size - 1, 0, size), inCorner(0, size - 1, size)]).toEqual([true, true, true]);
    expect(inCorner(size - 1, size - 1, size)).toBe(false);
    expect(inCorner(10, 10, size)).toBe(false);
  });
  it("модули под логотипом в путь не идут, а угловые уходят в свой путь", () => {
    const text = "https://trientes.org/en/ticket/" + "a".repeat(32);
    const plain = brandQrDrawing(text, BRAND_QR_PLAIN)!;
    expect(plain.corners).toBe("");
    expect(plain.level).toBe("M");
    const branded = brandQrDrawing(text, { ...BRAND_QR_PLAIN, logoUrl: "/x.png", cornerColor: "#1a2b6d" })!;
    expect(branded.level).toBe("H");
    expect(branded.corners.length).toBeGreaterThan(0);
    expect(branded.logo).not.toBeNull();
  });
  it("текст, который символ не вмещает, не рисуется вовсе", () => {
    expect(brandQrDrawing("x".repeat(120), { ...BRAND_QR_PLAIN, logoUrl: "/x.png" })).toBeNull();
  });
});

// Замер 19.12.2026 (этот же декодер): уровень M читается при выбитых 8 % площади и не
// читается при 12 %; H читается при 16 % и не у всякого символа при 20 %. Отсюда две
// ступени логотипа и уровень H при логотипе.
describe("автопроверка читаемости независимым декодером", () => {
  const origin = "https://trientes.org";
  it("обычный код читается", () => {
    expect(brandQrReadableEverywhere(BRAND_QR_PLAIN, origin)).toEqual({ ok: true });
  });
  it("обе ступени логотипа читаются на всех образцах", () => {
    for (const logoSize of ["small", "medium"] as const)
      expect(brandQrReadableEverywhere({ ...BRAND_QR_PLAIN, logoUrl: "/x.png", logoSize }, origin), logoSize).toEqual({ ok: true });
  });
  it("реестр ступеней не предлагает долю, которую переживает не всякий символ", () => {
    // 20 % ТЗ и 25 % замер отверг; наибольшая ступень — 16 %
    expect(Math.max(...Object.values(LOGO_SIZES))).toBeLessThanOrEqual(0.16);
  });
  it("светлый цвет модулей код губит — порог контраста стоит отдельно от декодера", () => {
    // декодер бинаризует и светлый код иногда читает, поэтому цвет судит contrastWithWhite,
    // а не эта проверка: два охранника отвечают на два разных вопроса
    const text = brandQrSamples(origin)[0]!;
    expect(brandQrReadable(text, { ...BRAND_QR_PLAIN, color: "#1a2b6d", logoUrl: "/x.png" })).toBe(true);
    expect(contrastWithWhite("#ffeecc")).toBeLessThan(MIN_QR_CONTRAST);
  });
  it("образцы покрывают билет, чек, абонемент и паспорт", () => {
    expect(brandQrSamples(origin).map((s) => s.split("/")[4])).toEqual(["ticket", "receipt", "pass", "product"]);
  });
});
