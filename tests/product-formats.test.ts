import { describe, expect, it } from "vitest";
import {
  FORMAT_AXIS,
  FORMAT_ORDER,
  defaultFormatVariant,
  formatActionKey,
  formatOf,
  formatsOffered,
  hasFormatAxis,
  isProductFormat,
  kindForFormat,
  offersFormats,
  showsPhysicalPlaces,
} from "@/lib/products/formats";
import { RUBRIC_FORMATS } from "@/lib/rubrics/tree";

const v = (format: string) => [{ key: FORMAT_AXIS, value: format }];

describe("виды занятия как ось паспорта (слайс DY)", () => {
  it("список видов — тот же, что в справочнике рубрик: второй разошёлся бы с первым", () => {
    expect(FORMAT_ORDER).toEqual(RUBRIC_FORMATS);
  });

  it("вид определяет тип позиции: очно и онлайн — занятие, видеокурс — цифровой товар", () => {
    expect(kindForFormat("onsite")).toBe("CLASS");
    expect(kindForFormat("online")).toBe("CLASS");
    expect(kindForFormat("course")).toBe("DIGITAL");
  });

  it("чужое значение видом не считается", () => {
    expect(isProductFormat("onsite")).toBe(true);
    expect(isProductFormat("studio")).toBe(false);
    expect(isProductFormat(null)).toBe(false);
  });

  it("вид читается из значений оси, а не угадывается по типу", () => {
    expect(formatOf(v("online"))).toBe("online");
    expect(formatOf([{ key: "size", value: "M" }])).toBeNull();
    expect(formatOf([{ key: FORMAT_AXIS, value: "zoom" }])).toBeNull();
  });

  it("ось формата опознаётся в наборе осей модели", () => {
    expect(hasFormatAxis([{ key: FORMAT_AXIS }])).toBe(true);
    expect(hasFormatAxis([{ key: "size" }])).toBe(false);
  });

  it("место из точек предприятия есть только у очного вида", () => {
    expect(showsPhysicalPlaces("onsite")).toBe(true);
    expect(showsPhysicalPlaces("online")).toBe(false);
    expect(showsPhysicalPlaces("course")).toBe(false);
    // Позиция без оси видов — обычная услуга: правило её не касается.
    expect(showsPhysicalPlaces(null)).toBe(true);
  });

  it("виды модели идут в порядке переключателя, а не в порядке заведения", () => {
    expect(formatsOffered([{ values: v("course") }, { values: v("onsite") }])).toEqual(["onsite", "course"]);
    expect(formatsOffered([{ values: [{ key: "size", value: "M" }] }])).toEqual([]);
  });

  it("вид по умолчанию — первый активный в порядке переключателя", () => {
    const online = { values: v("online"), published: true };
    const onsite = { values: v("onsite"), published: true };
    expect(defaultFormatVariant([online, onsite])).toBe(onsite);
    // Неопубликованный вид умолчанием не бывает: снаружи его нет (слайс DH).
    expect(defaultFormatVariant([{ values: v("onsite"), published: false }, online])).toBe(online);
    expect(defaultFormatVariant([{ values: v("onsite"), published: false }])).toBeNull();
    expect(defaultFormatVariant([])).toBeNull();
  });

  it("кнопка у вида своя, а у видеокурса слова «купить» нет: платежа не существует", () => {
    expect(formatActionKey("onsite")).toBe("book");
    expect(formatActionKey("online")).toBe("book_online");
    expect(formatActionKey("course")).toBeNull();
    expect(formatActionKey(null)).toBeNull();
  });

  it("ось видов предлагается только там, где направление разрешает больше одного", () => {
    expect(offersFormats(["onsite", "online"])).toBe(true);
    expect(offersFormats(["onsite", "online", "course"])).toBe(true);
    // Плавание: онлайн недоступен — переключатель с одной кнопкой был бы обманкой.
    expect(offersFormats(["onsite"])).toBe(false);
    expect(offersFormats([])).toBe(false);
  });
});
