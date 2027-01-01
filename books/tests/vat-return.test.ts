import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { fillReturnForm, formCodes, parseReturnForm, type CodeAmount } from "../src/country/return-form.js";
import { AT_U30 } from "../src/country/forms/at-u30.js";
import { SEED_PACKS } from "../src/country/seed.js";
import { readTaxCodes } from "../src/country/tax-codes.js";

const ca = (code: string, direction: "output" | "input", base: string, tax: string): CodeAmount => ({ code, direction, base: new Dec(base), tax: new Dec(tax) });

describe("шаблон декларации — правила", () => {
  const mini = (boxes: unknown[]) => ({ key: "T", version: "1", sections: [{ name: "s", boxes }] });

  it("разбор: ключи, ссылки, циклы, один итог", () => {
    expect(parseReturnForm(mini([{ id: "A", tax: [{ code: "N20", dir: "output", part: "tax" }], result: true }])).ok).toBe(true);
    expect(parseReturnForm(mini([{ id: "A", result: true }, { id: "A" }]))).toMatchObject({ code: "form_box_duplicate", at: "A" });
    expect(parseReturnForm(mini([{ id: "A", tax: [{ box: "ZZ", col: "tax" }], result: true }]))).toMatchObject({ code: "form_ref_unknown" });
    expect(parseReturnForm(mini([{ id: "A", tax: [{ box: "B", col: "tax" }], result: true }, { id: "B", tax: [{ box: "A", col: "tax" }] }]))).toMatchObject({ code: "form_cycle" });
    expect(parseReturnForm(mini([{ id: "A" }]))).toMatchObject({ code: "form_result_invalid" });
    expect(parseReturnForm(mini([{ id: "A", tax: [{ code: "N20", dir: "sideways", part: "tax" }], result: true }]))).toMatchObject({ code: "form_term_invalid" });
    expect(parseReturnForm({ ...mini([{ id: "A", result: true }]), version: "" })).toMatchObject({ code: "form_version_required" });
  });

  it("австрийская U30 проходит разбор, ссылается только на коды пакета AT", () => {
    const p = parseReturnForm(AT_U30);
    expect(p.ok).toBe(true);
    const at = readTaxCodes(SEED_PACKS.find((x) => x.country === "AT")!.taxCodes).map((c) => c.code);
    expect(formCodes(AT_U30).every((c) => at.includes(c))).toBe(true);
    // Графы бланка 2026: 4,9 % поставки — 124, приобретения в ЕС — 125.
    const kz = AT_U30.sections.flatMap((s) => s.boxes).map((b) => b.kz).filter(Boolean);
    expect(kz).toContain("124");
    expect(kz).toContain("125");
    expect(new Set(kz).size).toBe(kz.length);
    expect(AT_U30.sections.flatMap((s) => s.boxes).every((b) => b.name.de && b.name.en && b.name.ru)).toBe(true);
  });

  it("заполнение: графы, подсуммы, итог, неразнесённое", () => {
    const f = fillReturnForm(AT_U30, [
      ca("N20", "output", "100", "20"), ca("R10", "output", "10", "1"), ca("EX", "output", "50", "0"),
      ca("IG", "output", "300", "0"), ca("N20", "input", "40", "8"),
      ca("IE20", "output", "200", "40"), ca("IE20", "input", "200", "40"),
      ca("RC20", "output", "30", "6"), ca("RC20", "input", "30", "6"),
      ca("Z0", "output", "70", "0"),
    ]);
    const v = (id: string) => f.boxes.get(id)!;
    expect(v("000").base!.toString()).toBe("460"); // 100 + 10 + 50 + 300; Z0 своей графы не имеет
    expect(v("017").base!.toString()).toBe("300");
    expect(v("020").base!.toString()).toBe("50");
    expect(v("L4.13").base!.toString()).toBe("110");
    expect([v("022").base, v("022").tax].map(String)).toEqual(["100", "20"]);
    expect(v("029").tax!.toString()).toBe("1");
    expect(v("001").base).toBeNull();
    expect(v("057").tax!.toString()).toBe("6");
    expect(v("072").tax!.toString()).toBe("40");
    expect(v("060").tax!.toString()).toBe("8");
    expect(v("L5.13").tax!.toString()).toBe("54"); // 8 + 40 + 6
    expect(f.result).toMatchObject({ id: "095" });
    expect(f.result.value.toString()).toBe("13"); // 20 + 1 + 6 + 40 − 54
    expect(f.unmapped.map((u) => [u.code, u.direction, u.part, u.amount.toString()])).toEqual([["Z0", "output", "base", "70"]]);
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "r".repeat(48);
const A = { authorization: `Bearer ${ADMIN}` };
const app = buildApp({ db, adminKey: ADMIN });
let pk = "";
const tenant = async (externalId: string, country: string) => {
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId, name: externalId, country, baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  const h = { authorization: `Bearer ${k}` };
  return (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
};

beforeAll(async () => {
  await purgeTenants(db, { source: "vatret-test" });
  await db.countryPack.deleteMany({});
  await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: A, payload: { name: "t", source: "vatret-test" } })).json().key;
});
afterAll(async () => { await purgeTenants(db, { source: "vatret-test" }); await db.countryPack.deleteMany({}); await app.close(); await db.$disconnect(); });

describe("декларация по форме в API", () => {
  it("австрийская организация: графы U30 из журнала, итог сходится со сводкой", async () => {
    const call = await tenant("at1", "AT");
    const e = async (date: string, lines: unknown[]) => expect((await call("POST", "/v1/entries", { date, lines })).json().ok).toBe(true);
    await e("2026-12-03", [{ accountKey: "receivables", side: "D", amount: "120" }, { accountKey: "sales", side: "C", amount: "100" }, { accountKey: "vat_output", side: "C", amount: "20", taxCode: "N20", taxBase: "100" }]);
    await e("2026-12-04", [{ accountKey: "receivables", side: "D", amount: "11" }, { accountKey: "sales", side: "C", amount: "10" }, { accountKey: "vat_output", side: "C", amount: "1", taxCode: "R10", taxBase: "10" }]);
    await e("2026-12-05", [{ accountKey: "receivables", side: "D", amount: "300" }, { accountKey: "sales", side: "C", amount: "300", taxCode: "IG" }]);
    // Приобретение в ЕС: налог начислен и тут же к вычету.
    await e("2026-12-06", [{ accountKey: "inventory", side: "D", amount: "200" }, { accountKey: "payables", side: "C", amount: "200" },
      { accountKey: "vat_input", side: "D", amount: "40", taxCode: "IE20", taxBase: "200" }, { accountKey: "vat_output", side: "C", amount: "40", taxCode: "IE20", taxBase: "200" }]);
    await e("2026-12-07", [{ accountKey: "inventory", side: "D", amount: "40" }, { accountKey: "payables", side: "C", amount: "48" }, { accountKey: "vat_input", side: "D", amount: "8", taxCode: "N20", taxBase: "40" }]);

    const r = (await call("GET", "/v1/reports/vat-return?period=2026-12&locale=ru")).json();
    expect(r.ok).toBe(true);
    expect(r.form).toMatchObject({ key: "U30", verified: false });
    const box = (id: string) => r.sections.flatMap((s: { boxes: { id: string }[] }) => s.boxes).find((b: { id: string }) => b.id === id);
    expect(box("000").base).toBe("410");
    expect(box("017").base).toBe("300");
    expect([box("022").base, box("022").tax]).toEqual(["100", "20"]);
    expect(box("070").base).toBe("200");
    expect(box("065").tax).toBe("40");
    expect(box("060").tax).toBe("8");
    expect(box("001")).toMatchObject({ base: null, from_books: false });
    expect(box("022").name).toBe("20 % — основная ставка");
    expect(r.result).toEqual({ box: "095", value: "13" }); // 20 + 1 + 40 − 40 − 8
    expect(r.summary_payable).toBe("13");
    expect(r.gap).toBe("0");
    expect(r.unmapped).toEqual([]);

    // Строка налога без кода: сводка её считает, форма — нет, и расхождение названо.
    await call("POST", "/v1/tax-codes/N20/disable");
    await e("2026-12-08", [{ accountKey: "receivables", side: "D", amount: "12" }, { accountKey: "vat_output", side: "C", amount: "12", taxRate: "20", taxBase: "60" }]);
    const r2 = (await call("GET", "/v1/reports/vat-return?period=2026-12")).json();
    expect(r2.gap).toBe("-12");
    expect(r2.uncoded_tax_lines).toBe(1);
    expect(r2.missing_codes).toContain("N20");
    expect((await call("GET", "/v1/reports/vat-return?period=2026-13")).json().code).toBe("period_invalid");
  });

  it("страна без формы — 404; правка формы платформой снимает подпись и переживает посев", async () => {
    const call = await tenant("pt1", "PT");
    expect((await call("GET", "/v1/reports/vat-return?period=2026-12")).json().code).toBe("return_form_missing");
    const bad = await app.inject({ method: "PUT", url: "/admin/country-packs/PT/return-form", headers: A, payload: { form: { key: "X", version: "1", sections: [{ name: "s", boxes: [{ id: "A" }] }] } } });
    expect(bad.json().code).toBe("form_result_invalid");
    await app.inject({ method: "POST", url: "/admin/country-packs/PT/verify", headers: A, payload: { verified_by: "Консультант" } });
    const form = { key: "P01", version: "teste", sections: [{ name: { pt: "IVA" }, boxes: [{ id: "1", kz: "1", name: { en: "Tax" }, tax: [{ code: "V23", dir: "output", part: "tax" }], result: true }] }] };
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/PT/return-form", headers: A, payload: { form } })).json()).toEqual({ ok: true, key: "P01" });
    const pack = (await app.inject({ method: "GET", url: "/admin/country-packs/PT", headers: A })).json().pack;
    expect(pack.status).toBe("DRAFT");
    expect(pack.return_form.key).toBe("P01");
    expect((await call("GET", "/v1/reports/vat-return?period=2026-12")).json().form.key).toBe("P01");
    // Посев не перетирает правленую руками форму Австрии.
    await app.inject({ method: "PUT", url: "/admin/country-packs/AT/return-form", headers: A, payload: { form: { ...form, key: "ATX" } } });
    await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A });
    expect((await app.inject({ method: "GET", url: "/admin/country-packs/AT", headers: A })).json().pack.return_form.key).toBe("ATX");
  });
});
