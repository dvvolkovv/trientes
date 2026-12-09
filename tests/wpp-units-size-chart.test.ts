/**
 * Единицы по стране покупателя и размерная сетка (ТЗ WPP 17, слайс FB).
 *
 * Спека — `docs/superpowers/specs/2026-12-09-wpp-units-size-chart-design.md`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONVERTIBLE_UNITS,
  UNIT_SYSTEMS,
  convertUnit,
  isUnitSystem,
  numberFromText,
} from "@/lib/units/convert";
import {
  MAX_SIZE_ROWS,
  SIZE_COLUMNS,
  filledColumns,
  parseSizeChart,
  sizeChartApplies,
  sizeColumnFor,
} from "@/lib/products/size-chart";
import { SUPPORTED_LOCALES } from "@/lib/locales";

describe("пересчёт величин", () => {
  it("метрика конвертаций не делает: исходное значение и есть ответ", () => {
    for (const unit of CONVERTIBLE_UNITS) expect(convertUnit(1, unit, "METRIC")).toBeNull();
  });

  it("масса и длина одинаковы у обеих имперских систем", () => {
    expect(convertUnit(250, "g", "US")).toEqual({ value: 8.82, unit: "oz" });
    expect(convertUnit(250, "g", "UK")).toEqual({ value: 8.82, unit: "oz" });
    expect(convertUnit(2, "kg", "US")).toEqual({ value: 4.41, unit: "lb" });
    expect(convertUnit(96, "cm", "US")).toEqual({ value: 37.8, unit: "in" });
    expect(convertUnit(96, "cm", "UK")).toEqual({ value: 37.8, unit: "in" });
    expect(convertUnit(1.8, "m", "US")).toEqual({ value: 5.91, unit: "ft" });
  });

  it("объём у США и Великобритании **разный** — ровно поэтому систем три, а не две", () => {
    const us = convertUnit(500, "ml", "US");
    const uk = convertUnit(500, "ml", "UK");
    expect(us).toEqual({ value: 16.9, unit: "flozUs" });
    expect(uk).toEqual({ value: 17.6, unit: "flozUk" });
    expect(us!.value).not.toBe(uk!.value);
    expect(convertUnit(10, "l", "US")).toEqual({ value: 2.64, unit: "galUs" });
    expect(convertUnit(10, "l", "UK")).toEqual({ value: 2.2, unit: "galUk" });
  });

  it("единица, которую мы не пересчитываем, остаётся как есть", () => {
    for (const unit of ["min", "GB", "W", "V", "%", "place", "visit", "year", "lesson"]) {
      expect(convertUnit(60, unit, "US")).toBeNull();
    }
  });

  it("мелкая величина не округляется в ноль", () => {
    expect(convertUnit(0.5, "mm", "US")).toEqual({ value: 0.02, unit: "in" });
  });

  it("число из строки: запятая живая, слова числом не являются", () => {
    expect(numberFromText(" 250 ")).toBe(250);
    expect(numberFromText("2,5")).toBe(2.5);
    expect(numberFromText("около 250")).toBeNull();
    expect(numberFromText("")).toBeNull();
  });

  it("система единиц опознаётся только из реестра", () => {
    for (const s of UNIT_SYSTEMS) expect(isUnitSystem(s)).toBe(true);
    expect(isUnitSystem("IMPERIAL")).toBe(false);
    expect(isUnitSystem(null)).toBe(false);
  });
});

describe("размерная сетка", () => {
  const row = { label: "M", us: "8", eu: "38", uk: "10", jp: "11", cn: "165", measureCm: "96" };

  it("разбирает строку и мерку", () => {
    const r = parseSizeChart({ measureLabel: " Обхват груди ", rows: [row] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value?.measureLabel).toBe("Обхват груди");
    expect(r.value?.rows[0]).toEqual({ label: "M", us: "8", eu: "38", uk: "10", jp: "11", cn: "165", measureCm: 96 });
  });

  it("пустые строки формы выбрасываются, а сетка без строк — это её отсутствие", () => {
    const r = parseSizeChart({ rows: [{ label: "", us: "", eu: "", uk: "", jp: "", cn: "", measureCm: "" }] });
    expect(r).toEqual({ ok: true, value: null });
    expect(parseSizeChart(null)).toEqual({ ok: true, value: null });
  });

  it("строка без единого соответствия отвергается вслух, а не молча", () => {
    expect(parseSizeChart({ rows: [{ label: "M" }] })).toEqual({ ok: false, reason: "size_row_empty" });
    expect(parseSizeChart({ rows: [{ label: "", us: "8" }] })).toEqual({ ok: false, reason: "size_row_empty" });
  });

  it("мерка — положительное число в разумных сантиметрах", () => {
    expect(parseSizeChart({ rows: [{ label: "M", measureCm: "0" }] })).toEqual({ ok: false, reason: "size_chart_invalid" });
    expect(parseSizeChart({ rows: [{ label: "M", measureCm: "900" }] })).toEqual({ ok: false, reason: "size_chart_invalid" });
    expect(parseSizeChart({ rows: [{ label: "M", measureCm: "много" }] })).toEqual({ ok: false, reason: "size_chart_invalid" });
    const ok = parseSizeChart({ rows: [{ label: "M", measureCm: "25,5" }] });
    expect(ok.ok && ok.value?.rows[0].measureCm).toBe(25.5);
  });

  it("мерка читается и из базы (число), и из формы (строка)", () => {
    // Живой прогон поймал это первым: в JSONB лежит число, а разбор читал только строку,
    // и колонка мерок исчезала при каждом чтении из базы.
    const fromDb = parseSizeChart({ rows: [{ label: "M", measureCm: 96 }] });
    expect(fromDb.ok && fromDb.value?.rows[0].measureCm).toBe(96);
    const fromForm = parseSizeChart({ rows: [{ label: "M", measureCm: "96" }] });
    expect(fromForm.ok && fromForm.value?.rows[0].measureCm).toBe(96);
  });

  it("потолок строк назван и отвергается, а не обрезается молча", () => {
    const rows = Array.from({ length: MAX_SIZE_ROWS + 1 }, (_, i) => ({ label: `S${i}`, eu: "38" }));
    expect(parseSizeChart({ rows })).toEqual({ ok: false, reason: "size_chart_too_many" });
  });

  it("колонка покупателя — по карте стран; страны вне карты колонку не выделяют", () => {
    expect(sizeColumnFor("US")).toBe("us");
    expect(sizeColumnFor("ca")).toBe("us");
    expect(sizeColumnFor("GB")).toBe("uk");
    expect(sizeColumnFor("IE")).toBe("uk");
    expect(sizeColumnFor("CZ")).toBe("eu");
    expect(sizeColumnFor("JP")).toBe("jp");
    expect(sizeColumnFor("CN")).toBe("cn");
    expect(sizeColumnFor("BR")).toBeNull();
    expect(sizeColumnFor(null)).toBeNull();
  });

  it("пустая колонка покупателю не показывается", () => {
    const r = parseSizeChart({ rows: [{ label: "M", eu: "38", measureCm: "96" }] });
    expect(r.ok && filledColumns(r.value!)).toEqual(["eu"]);
  });

  it("сетка бывает только у товара", () => {
    expect(sizeChartApplies("GOODS")).toBe(true);
    for (const kind of ["SERVICE", "CLASS", "DIGITAL", "BOOKING", "PASS", "nonsense"]) {
      expect(sizeChartApplies(kind)).toBe(false);
    }
  });
});

describe("слова", () => {
  const messages = (locale: string) =>
    JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as Record<string, never>;
  const at = (obj: unknown, path: string): unknown =>
    path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);

  it("у каждой колонки и каждой имперской единицы есть подпись во всех языках", () => {
    const units = ["oz", "lb", "in", "ft", "flozUs", "flozUk", "galUs", "galUk", "cm", "mm", "l"];
    for (const locale of SUPPORTED_LOCALES) {
      const m = messages(locale);
      for (const unit of units) {
        expect(at(m, `products.attrUnit.${unit}`), `attrUnit.${unit} (${locale})`).toBeTypeOf("string");
      }
      for (const col of SIZE_COLUMNS) {
        expect(at(m, `products.sizeChart.column.${col}`), `column ${col} (${locale})`).toBeTypeOf("string");
        expect(at(m, `cabinetProducts.sizeColumn.${col}`), `cabinet column ${col} (${locale})`).toBeTypeOf("string");
      }
      for (const key of ["heading", "label", "yours", "measure", "note", "noColumn", "marked", "pickCountry"]) {
        expect(at(m, `products.sizeChart.${key}`), `sizeChart.${key} (${locale})`).toBeTypeOf("string");
      }
      for (const reason of ["size_chart_invalid", "size_chart_too_many", "size_row_empty"]) {
        expect(at(m, `cabinetProducts.error.${reason}`), `${reason} (${locale})`).toBeTypeOf("string");
      }
      for (const system of UNIT_SYSTEMS) {
        expect(at(m, `admin.countryProfiles.unit.${system}`), `unit ${system} (${locale})`).toBeTypeOf("string");
      }
    }
  });
});
