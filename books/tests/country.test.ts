import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { PARAMS, paramDef, parseParam, ratesOn, readPackValues, valueToText, type Rate } from "../src/country/params.js";
import { SEED_PACKS } from "../src/country/seed.js";
import { COUNTRY_WORD_KEYS } from "../src/panel/country-words.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");

describe("параметры пакета — чистые правила", () => {
  const rates = paramDef("vat_rates")!;
  it("ставки: числа, даты «с»/«по» на любом из языков, пояснение после #", () => {
    const r = parseParam(rates, "20\n4,9 с 2026-07-01 # продукты\n0 from 2024-01-01 to 2025-12-31\n\n13");
    expect(r).toEqual({ ok: true, value: [{ rate: 20 }, { rate: 4.9, from: "2026-07-01", note: "продукты" }, { rate: 0, from: "2024-01-01", to: "2025-12-31" }, { rate: 13 }] });
    expect(parseParam(rates, "5 по 2026-01-01")).toEqual({ ok: true, value: [{ rate: 5, to: "2026-01-01" }] });
  });
  it("ставки: негодное отвергается с номером строки", () => {
    expect(parseParam(rates, "20\n120")).toMatchObject({ ok: false, code: "rate_invalid", line: 2 });
    expect(parseParam(rates, "20 2026-13-40")).toMatchObject({ ok: false, code: "rate_date_invalid", line: 1 });
    expect(parseParam(rates, "20 2026-05-01 2026-01-01")).toMatchObject({ ok: false, code: "rate_date_invalid" });
    expect(parseParam(rates, "  ")).toMatchObject({ ok: false, code: "value_required" });
  });
  it("текст формы и разбор — один синтаксис туда и обратно", () => {
    for (const p of SEED_PACKS) for (const [k, e] of Object.entries(p.values)) {
      const def = paramDef(k)!;
      expect(parseParam(def, valueToText(def, e.value))).toEqual({ ok: true, value: e.value });
    }
  });
  it("ставки на дату: 4,9 % в Австрии с 1 июля 2026", () => {
    const at = SEED_PACKS.find((p) => p.country === "AT")!.values.vat_rates.value as Rate[];
    expect(ratesOn(at, "2026-06-30")).toEqual([20, 13, 10, 0]);
    expect(ratesOn(at, "2026-07-01")).toEqual([20, 13, 10, 4.9, 0]);
  });
  it("прочие типы", () => {
    expect(parseParam(paramDef("vat_small_business_limit")!, "55 000")).toEqual({ ok: true, value: "55000" });
    expect(parseParam(paramDef("retention_years")!, "40")).toMatchObject({ ok: false });
    expect(parseParam(paramDef("crypto_method")!, "LIFO")).toMatchObject({ ok: false, code: "choice_invalid" });
    expect(parseParam(paramDef("einvoice_b2b_required")!, "no")).toEqual({ ok: true, value: false });
  });
  it("из базы: негодное отбрасывается, источник только https", () => {
    const v = readPackValues({ vat_rates: { value: [{ rate: 500 }] }, retention_years: { value: 7, source: "javascript:alert(1)" }, nope: { value: 1 } });
    expect(v).toEqual({ retention_years: { value: 7 } });
  });
  it("посев проходит свою же проверку целиком, у Австрии — все параметры", () => {
    for (const p of SEED_PACKS) expect(Object.keys(readPackValues(p.values)).length).toBe(Object.keys(p.values).length);
    expect(Object.keys(SEED_PACKS.find((p) => p.country === "AT")!.values).sort()).toEqual(PARAMS.map((p) => p.key).sort());
    // Германия (KW): всё, что у неё есть в законе; чего нет (допуска сверх порога, порогов кассы,
    // особой ставки на крипту), в пакете нет — пустое поле честнее выдуманного числа.
    const de = SEED_PACKS.find((p) => p.country === "DE")!;
    // Зарплата (LJ): единого потолка взносов нет (у ветвей страхования свои), налог — руками (PAP 2027 не окончателен).
    const absent = ["vat_small_business_tolerance", "fiscal_turnover_limit", "fiscal_cash_limit", "crypto_gains_rate", "payroll_si_ceiling", "payroll_tax_brackets"];
    expect(Object.keys(de.values).sort()).toEqual(PARAMS.map((p) => p.key).filter((k) => !absent.includes(k)).sort());
    expect(ratesOn(de.values.vat_rates.value as Rate[], "2027-01-01")).toEqual([19, 7, 0]);
    expect(de.values.crypto_method.value).toBe("FIFO");
    for (const e of Object.values(de.values)) if (e.source) expect(e.source).toMatch(/^https:\/\//);
  });
  it("у каждого параметра и варианта есть слова на обоих языках", () => {
    for (const W of [COUNTRY_WORD_KEYS.EN, COUNTRY_WORD_KEYS.RU]) {
      for (const p of PARAMS) {
        expect(W[`p_${p.key}`], p.key).toBeTruthy();
        for (const o of p.options ?? []) expect(W[`o_${o}`], o).toBeTruthy();
      }
      for (const g of new Set(PARAMS.map((p) => p.group))) expect(W[`g_${g}`]).toBeTruthy();
    }
  });
});

describe("правила страны через API", () => {
  const db = makeDb(url);
  const ADMIN = "k".repeat(48);
  const app = buildApp({ db, adminKey: ADMIN });
  const A = { authorization: `Bearer ${ADMIN}` };
  let pk: string; let h: Record<string, string>;

  beforeAll(async () => {
    await purgeTenants(db, { source: "country-test" });
    await db.countryPack.deleteMany({});
    expect((await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A })).json().created).toContain("AT");
    pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: A, payload: { name: "t", source: "country-test" } })).json().key;
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "c1", name: "Wien GmbH", country: "AT", baseCurrency: "EUR", profiles: ["trade"] } })).json().tenant;
    const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
    h = { authorization: `Bearer ${k}` };
    tenantId = t.id;
  });
  let tenantId = "";
  afterAll(async () => { await purgeTenants(db, { source: "country-test" }); await db.countryPack.deleteMany({}); await db.$disconnect(); });

  const rules = async () => (await app.inject({ method: "GET", url: "/v1/country-rules", headers: h })).json();

  it("новая австрийская организация получает метод монет из пакета", async () => {
    const r = await rules();
    expect(r.pack).toMatchObject({ currency: "EUR", status: "DRAFT" });
    const m = r.rules.find((x: { key: string }) => x.key === "crypto_method");
    expect(m).toMatchObject({ effective: "AVERAGE", from: "pack", own: null });
    expect(r.rules.find((x: { key: string }) => x.key === "vat_small_business_limit").hint.source).toMatch(/^https:\/\/www\.usp\.gv\.at/);
  });

  it("своё значение сильнее подсказки и снимается обратно", async () => {
    const put = await app.inject({ method: "PUT", url: "/v1/country-rules/vat_filing_period", headers: h, payload: { text: "monthly", note: "оборот выше порога", by: "Анна" } });
    expect(put.json()).toEqual({ ok: true });
    let r = (await rules()).rules.find((x: { key: string }) => x.key === "vat_filing_period");
    expect(r).toMatchObject({ effective: "monthly", from: "own", own: { note: "оборот выше порога", set_by: "Анна" } });
    expect((await app.inject({ method: "PUT", url: "/v1/country-rules/vat_rates", headers: h, payload: { text: "20\n300" } })).json()).toMatchObject({ code: "rate_invalid", line: 2 });
    expect((await app.inject({ method: "PUT", url: "/v1/country-rules/nope", headers: h, payload: { text: "1" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: "/v1/country-rules/vat_filing_period", headers: h })).json()).toEqual({ ok: true });
    r = (await rules()).rules.find((x: { key: string }) => x.key === "vat_filing_period");
    expect(r).toMatchObject({ effective: "quarterly", from: "pack", own: null });
  });

  it("метод монет пишется своей дверью организации", async () => {
    expect((await app.inject({ method: "PUT", url: "/v1/country-rules/crypto_method", headers: h, payload: { text: "FIFO" } })).json()).toEqual({ ok: true });
    expect((await rules()).rules.find((x: { key: string }) => x.key === "crypto_method")).toMatchObject({ effective: "FIFO", from: "own" });
    await app.inject({ method: "DELETE", url: "/v1/country-rules/crypto_method", headers: h });
    expect((await rules()).rules.find((x: { key: string }) => x.key === "crypto_method")).toMatchObject({ effective: "AVERAGE", from: "pack" });
  });

  it("админ правит подсказку: подпись консультанта снимается, посев её не затирает", async () => {
    expect((await app.inject({ method: "POST", url: "/admin/country-packs/AT/verify", headers: A, payload: { verified_by: "Steuerberater X" } })).json()).toEqual({ ok: true });
    expect((await rules()).pack.status).toBe("VERIFIED");
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/AT/retention_years", headers: A, payload: { text: "10", note: "проверить", note_locale: "ru" } })).json()).toEqual({ ok: true });
    const pack = (await app.inject({ method: "GET", url: "/admin/country-packs/AT", headers: A })).json().pack;
    expect(pack).toMatchObject({ status: "DRAFT", verified_by: null, edited_keys: ["retention_years"] });
    expect(pack.values.retention_years).toMatchObject({ value: 10, note: { ru: "проверить" } });
    expect(pack.values.retention_years.source).toMatch(/ris\.bka\.gv\.at/); // источник не потерян
    await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A });
    expect((await app.inject({ method: "GET", url: "/admin/country-packs/AT", headers: A })).json().pack.values.retention_years.value).toBe(10);
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/AT/retention_years", headers: A, payload: { text: "7", source: "http://x.at" } })).json().code).toBe("source_invalid");
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/AT/retention_years", headers: h, payload: { text: "7" } })).statusCode).toBe(401);
  });

  it("новая страна заводится с правки, без валюты — отказ", async () => {
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/NO/vat_rates", headers: A, payload: { text: "25\n15\n12" } })).json().code).toBe("currency_required");
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/NO/vat_rates", headers: A, payload: { text: "25\n15\n12", currency: "nok" } })).json()).toEqual({ ok: true });
    expect((await app.inject({ method: "GET", url: "/admin/country-packs/NO", headers: A })).json().pack).toMatchObject({ currency: "NOK", values: { vat_rates: { value: [{ rate: 25 }, { rate: 15 }, { rate: 12 }] } } });
  });

  it("панель: страница правил, своё значение формой, наблюдатель без форм", async () => {
    const enter = async (role: "VIEW" | "EDIT") => {
      const r = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${pk}` }, payload: { userRef: "u1", userName: "Анна", role, locale: "ru" } });
      const e = await app.inject({ method: "GET", url: r.json().path.replace(/^\/books/, "") });
      return String(e.headers["set-cookie"]).split(";")[0];
    };
    const ck = await enter("EDIT");
    const pg = await app.inject({ method: "GET", url: "/panel/country", headers: { cookie: ck } });
    expect(pg.statusCode).toBe(200);
    expect(pg.body).toContain("Правила страны");
    expect(pg.body).toContain("4,9 %");
    expect(pg.body).toContain("скользящая средняя");
    expect(pg.body).toContain("Ещё не проверено");
    const csrf = /name="csrf" value="([^"]+)"/.exec(pg.body)![1];
    const post = (body: string) => app.inject({ method: "POST", url: "/panel/country/invoice_small_limit", headers: { cookie: ck, "content-type": "application/x-www-form-urlencoded" }, payload: body });
    expect((await post(`csrf=${csrf}&v=abc`)).headers.location).toContain("e=money_invalid");
    expect((await post(`csrf=${csrf}&v=250&note=x`)).headers.location).toContain("ok=1");
    expect((await rules()).rules.find((x: { key: string }) => x.key === "invoice_small_limit")).toMatchObject({ effective: "250", from: "own" });
    const inv = await app.inject({ method: "GET", url: "/panel/invoices/new?k=sale", headers: { cookie: ck } });
    expect(inv.body).toContain('<datalist id="vat-rates"><option value="20">');
    const vk = await enter("VIEW");
    const vp = await app.inject({ method: "GET", url: "/panel/country", headers: { cookie: vk } });
    expect(vp.body).not.toContain('name="csrf"');
    expect(vp.body).toContain("Менять значения может");
  });
});
