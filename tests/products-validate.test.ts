import { describe, expect, it } from "vitest";
import { diffProduct, isOwnMediaUrl, validateProductInput } from "@/lib/products/validate";

const base = {
  name: "Молоко «Домик в деревне» 3,2%",
  category: "food",
  language: "ru",
  description: "Пастеризованное молоко жирностью 3,2 процента в упаковке один литр.",
};

describe("validateProductInput", () => {
  it("takes a filled passport and trims it", () => {
    const r = validateProductInput({ ...base, brand: " Домик ", gtin: " 5449-0000 0099 6 " });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.brand).toBe("Домик");
    expect(r.data.gtin).toBe("5449000000996");
    expect(r.data.usage).toBeNull();
  });

  it("refuses a bad barcode out loud instead of clearing it", () => {
    // Молча обнулив код, мы завели бы паспорт-двойник вместо склейки.
    expect(validateProductInput({ ...base, gtin: "5449000000997" })).toEqual({ ok: false, reason: "gtin_invalid" });
  });

  it("names every refusal by its own code", () => {
    expect(validateProductInput({ ...base, name: "  " })).toEqual({ ok: false, reason: "name_required" });
    expect(validateProductInput({ ...base, category: "weapons" })).toEqual({ ok: false, reason: "category_invalid" });
    expect(validateProductInput({ ...base, language: "xx" })).toEqual({ ok: false, reason: "language_invalid" });
  });

  it("saves a passport without a description: that is a second-level requirement", () => {
    // Найдено мастером (DK): L1 — «название, категория, обложка», и публикация DH идёт
    // ровно на L1, а форма прежде не давала сохранить шаг «Основное» без описания.
    const r = validateProductInput({ ...base, description: "" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.description).toBe("");
  });

  it("takes media only from our own upload root", () => {
    const good = "/uploads/products/abc123/deadbeef.jpg";
    expect(isOwnMediaUrl(good)).toBe(true);
    expect(isOwnMediaUrl("https://evil.example/x.jpg")).toBe(false);
    expect(isOwnMediaUrl("/uploads/points/abc/x.jpg")).toBe(false);
    expect(isOwnMediaUrl("/uploads/products/../../etc/passwd")).toBe(false);

    expect(validateProductInput({ ...base, photos: [{ url: good }] }).ok).toBe(true);
    expect(validateProductInput({ ...base, photos: [{ url: "https://evil.example/x.jpg" }] })).toEqual({
      ok: false,
      reason: "bad_media_url",
    });
  });

  it("caps photos and documents", () => {
    const photos = Array.from({ length: 9 }, (_, i) => ({ url: `/uploads/products/abc/${i}aaaa.jpg` }));
    expect(validateProductInput({ ...base, photos })).toEqual({ ok: false, reason: "too_many_photos" });
    expect(
      validateProductInput({ ...base, documents: [{ kind: "nonsense", url: "/uploads/products/abc/a.pdf" }] }),
    ).toEqual({ ok: false, reason: "bad_document_kind" });
  });
});

describe("diffProduct", () => {
  it("names the fields that changed, not the fact of an edit", () => {
    const d = diffProduct({ name: "A", brand: null }, { name: "B", brand: null });
    expect(d).toEqual([{ field: "name", before: "A", after: "B" }]);
  });

  it("sees a changed list of attributes and ignores an unchanged one", () => {
    const attrs = [{ key: "Вес", value: "1", unit: "кг" }];
    expect(diffProduct({ attributes: attrs }, { attributes: attrs })).toEqual([]);
    // Снятие всех характеристик остаётся правкой, но «пусто» приводится к `null`:
    // пустой список и отсутствие значения — одно и то же (починка, найденная в ED).
    expect(diffProduct({ attributes: attrs }, { attributes: [] })).toEqual([
      { field: "attributes", before: attrs, after: null },
    ]);
  });
});

describe("diffProduct and the order of keys", () => {
  it("does not call a reordered JSONB object an edit", () => {
    // Postgres отдаёт {key, unit, value}, форма шлёт {key, value, unit} — это одно и то же,
    // и прежний diff писал ложную правку при каждом сохранении (поймано живым прогоном).
    const fromDb = [{ key: "Объём", unit: "л", value: "0,5" }];
    const fromForm = [{ key: "Объём", value: "0,5", unit: "л" }];
    expect(diffProduct({ attributes: fromDb }, { attributes: fromForm })).toEqual([]);
  });

  it("treats a missing optional field and null as the same", () => {
    expect(diffProduct({ photos: [{ url: "/u/a.jpg" }] }, { photos: [{ url: "/u/a.jpg", label: undefined }] })).toEqual([]);
  });

  it("still sees a real change inside the list", () => {
    expect(
      diffProduct({ attributes: [{ key: "Объём", value: "0,5" }] }, { attributes: [{ key: "Объём", value: "1,0" }] }).length,
    ).toBe(1);
  });
});

describe("пустой список не считается правкой", () => {
  it("null в базе и [] из формы — одно и то же", () => {
    // Найдено живым прогоном ED: ложная правка «documents» попадала в блок, не открытый
    // участнику паспорта, и сохранение описания отвергалось.
    expect(diffProduct({ documents: null, photos: null }, { documents: [], photos: [] })).toEqual([]);
    expect(diffProduct({ attributes: [] }, { attributes: null })).toEqual([]);
    // Настоящее появление строки правкой остаётся.
    expect(
      diffProduct({ documents: null }, { documents: [{ kind: "cert", url: "/uploads/products/c1/a.pdf" }] }).map((c) => c.field),
    ).toEqual(["documents"]);
  });
});
