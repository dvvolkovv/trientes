import type { CountryPack, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { setCryptoMethod } from "../core/crypto.js";
import { checkValue, paramDef, parseParam, parseSource, PARAMS, readNote, readPackValues, valueToText, type Note, type PackEntry, type PackValues, type ParamDef, type ParamValue, type Rate } from "./params.js";
import { SEED_PACKS } from "./seed.js";
import { readReturnForm } from "./return-form.js";
import { readTaxCodes } from "./tax-codes.js";

// Страновой пакет и свои значения организации (слайс KM). Действует своё значение,
// иначе подсказка пакета. Подсказку правит платформа (админ), своё — организация.

export type RuleView = {
  def: ParamDef;
  hint: PackEntry | null;
  own: { value: ParamValue; note: string | null; setBy: string | null; setAt: Date } | null;
  effective: ParamValue | null;
  /** Откуда действующее: своё, подсказка пакета или ничего. */
  from: "own" | "pack" | "none";
};

export type RulesBook = {
  country: string | null;
  pack: { currency: string; status: CountryPack["status"]; checkedOn: string; verifiedBy: string | null; verifiedAt: Date | null } | null;
  rules: RuleView[];
};

export type RuleFail = { ok: false; status: number; code: string; line?: number };

export async function readPack(db: PrismaClient | Prisma.TransactionClient, country: string | null) {
  if (!country) return null;
  return db.countryPack.findUnique({ where: { country } });
}

export async function readRules(db: PrismaClient, tenant: Tenant): Promise<RulesBook> {
  const [pack, own] = await Promise.all([
    readPack(db, tenant.country),
    db.tenantRule.findMany({ where: { tenantId: tenant.id } }),
  ]);
  const hints = readPackValues(pack?.values);
  const rules = PARAMS.map((def): RuleView => {
    const hint = hints[def.key] ?? null;
    let mine: RuleView["own"] = null;
    if (def.ownDoor === "cryptoMethod") {
      // Метод монет живёт у организации всегда (умолчание FIFO). Своим считаем его,
      // только если он отличается от подсказки — иначе это просто подсказка.
      mine = hint && hint.value === tenant.cryptoMethod ? null : { value: tenant.cryptoMethod, note: null, setBy: null, setAt: tenant.updatedAt };
    } else {
      const r = own.find((x) => x.key === def.key);
      const v = r ? checkValue(def, r.value) : null;
      if (r && v?.ok) mine = { value: v.value, note: r.note, setBy: r.setBy, setAt: r.setAt };
    }
    const effective = mine?.value ?? hint?.value ?? null;
    return { def, hint, own: mine, effective, from: mine ? "own" : hint ? "pack" : "none" };
  });
  return {
    country: tenant.country,
    pack: pack ? { currency: pack.currency, status: pack.status, checkedOn: pack.checkedOn, verifiedBy: pack.verifiedBy, verifiedAt: pack.verifiedAt } : null,
    rules,
  };
}

/** Действующие ставки налога на дату — подсказка форме счёта. */
export async function vatRatesOn(db: PrismaClient, tenant: Tenant, date: string): Promise<number[]> {
  const book = await readRules(db, tenant);
  const r = book.rules.find((x) => x.def.key === "vat_rates");
  if (!r?.effective || !Array.isArray(r.effective)) return [];
  const rates = r.effective as Rate[];
  return [...new Set(rates.filter((x) => (!x.from || x.from <= date) && (!x.to || x.to >= date)).map((x) => x.rate))];
}

/** Своё значение организации. Текст — тем же синтаксисом, что форма; `null` — снять своё. */
export async function setTenantRule(
  db: PrismaClient, tenant: Tenant, actor: Actor,
  b: { key: string; text: string | null; note?: string | null; byName?: string },
): Promise<{ ok: true } | RuleFail> {
  const def = paramDef(b.key);
  if (!def) return { ok: false, status: 404, code: "param_unknown" };
  if (def.ownDoor === "cryptoMethod") {
    // Одна дверь к методу монет: снять своё — вернуть подсказку пакета.
    let method = b.text?.trim() ?? "";
    if (b.text === null) {
      const hint = readPackValues((await readPack(db, tenant.country))?.values)[def.key];
      if (!hint) return { ok: false, status: 409, code: "no_hint" };
      method = String(hint.value);
    }
    const r = await setCryptoMethod(db, tenant, actor, { method, byName: b.byName });
    return r.ok ? { ok: true } : { ok: false, status: r.status, code: r.code };
  }
  if (b.text === null) {
    const del = await db.tenantRule.deleteMany({ where: { tenantId: tenant.id, key: def.key } });
    if (del.count) await audit(db, actor, "COUNTRY_RULE_CLEARED", tenant.id, { key: def.key, ...(b.byName ? { name: b.byName } : {}) });
    return { ok: true };
  }
  const p = parseParam(def, b.text);
  if (!p.ok) return { ok: false, status: 400, code: p.code, line: p.line };
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  await db.$transaction(async (tx) => {
    await tx.tenantRule.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key: def.key } },
      create: { tenantId: tenant.id, key: def.key, value: p.value as Prisma.InputJsonValue, note, setBy: b.byName ?? null },
      update: { value: p.value as Prisma.InputJsonValue, note, setBy: b.byName ?? null, setAt: new Date() },
    });
    await audit(tx, actor, "COUNTRY_RULE_SET", tenant.id, { key: def.key, value: p.value as Prisma.InputJsonValue, ...(b.byName ? { name: b.byName } : {}) });
  });
  return { ok: true };
}

// ── Платформа: подсказки пакета ─────────────────────────────────────────────

const COUNTRY = /^[A-Z]{2}$/;
const CURRENCY = /^[A-Z]{3}$/;

export async function setPackValue(
  db: PrismaClient, actor: Actor,
  b: { country: string; key: string; text: string | null; source?: string; note?: string; noteLocale?: string; currency?: string; byName?: string },
): Promise<{ ok: true } | RuleFail> {
  const country = b.country.trim().toUpperCase();
  if (!COUNTRY.test(country)) return { ok: false, status: 400, code: "country_invalid" };
  const def = paramDef(b.key);
  if (!def) return { ok: false, status: 404, code: "param_unknown" };
  const src = parseSource(b.source ?? "");
  if (!src.ok) return { ok: false, status: 400, code: "source_invalid" };
  const parsed = b.text === null ? null : parseParam(def, b.text);
  if (parsed && !parsed.ok) return { ok: false, status: 400, code: parsed.code, line: parsed.line };
  return db.$transaction(async (tx) => {
    const pack = await tx.countryPack.findUnique({ where: { country } });
    const cur = (b.currency ?? pack?.currency ?? "").trim().toUpperCase();
    if (!CURRENCY.test(cur)) return { ok: false as const, status: 400, code: "currency_required" };
    const values = readPackValues(pack?.values);
    if (parsed?.ok) {
      const loc = /^[a-z]{2}$/.test(b.noteLocale ?? "") ? b.noteLocale! : "en";
      const note: Note = { ...(values[def.key]?.note ?? {}) };
      if (b.note !== undefined) { if (b.note.trim()) note[loc] = b.note.trim().slice(0, 500); else delete note[loc]; }
      const source = b.source === undefined ? values[def.key]?.source ?? null : src.value;
      values[def.key] = { value: parsed.value, ...(source ? { source } : {}), ...(Object.keys(note).length ? { note } : {}) };
    } else delete values[def.key];
    const edited = [...new Set([...(pack?.editedKeys ?? []), def.key])];
    // Правка подсказки снимает подпись консультанта: он подписывал другое.
    const data = { currency: cur, values: values as Prisma.InputJsonValue, editedKeys: edited, editedAt: new Date(), editedBy: b.byName ?? null, status: "DRAFT" as const, verifiedBy: null, verifiedAt: null };
    if (pack) await tx.countryPack.update({ where: { country }, data });
    else await tx.countryPack.create({ data: { country, checkedOn: new Date().toISOString().slice(0, 10), ...data } });
    await audit(tx, actor, "COUNTRY_PACK_EDITED", null, { country, key: def.key, cleared: !parsed, ...(b.byName ? { name: b.byName } : {}) });
    return { ok: true as const };
  });
}

export async function verifyPack(db: PrismaClient, actor: Actor, b: { country: string; by: string | null; byName?: string }): Promise<{ ok: true } | RuleFail> {
  const country = b.country.trim().toUpperCase();
  const pack = COUNTRY.test(country) ? await db.countryPack.findUnique({ where: { country } }) : null;
  if (!pack) return { ok: false, status: 404, code: "not_found" };
  const by = b.by?.trim() ?? "";
  if (by && by.length < 3) return { ok: false, status: 400, code: "verifier_required" };
  await db.countryPack.update({
    where: { country },
    data: by ? { status: "VERIFIED", verifiedBy: by.slice(0, 120), verifiedAt: new Date() } : { status: "DRAFT", verifiedBy: null, verifiedAt: null },
  });
  await audit(db, actor, by ? "COUNTRY_PACK_VERIFIED" : "COUNTRY_PACK_UNVERIFIED", null, { country, ...(by ? { by } : {}), ...(b.byName ? { name: b.byName } : {}) });
  return { ok: true };
}

/**
 * Посев: заводит пакеты и недостающие ключи, обновляет ключи посева, но не трогает
 * поправленного руками (`editedKeys`) и подписанного консультантом пакета.
 */
export async function seedPacks(db: PrismaClient): Promise<{ created: string[]; updated: string[]; kept: string[] }> {
  const out = { created: [] as string[], updated: [] as string[], kept: [] as string[] };
  for (const s of SEED_PACKS) {
    const values = readPackValues(s.values);
    const pack = await db.countryPack.findUnique({ where: { country: s.country } });
    const codes = s.taxCodes?.length ? (s.taxCodes as unknown as Prisma.InputJsonValue) : undefined;
    const form = s.returnForm ? (s.returnForm as unknown as Prisma.InputJsonValue) : undefined;
    if (!pack) {
      await db.countryPack.create({ data: { country: s.country, currency: s.currency, checkedOn: s.checkedOn, values: values as Prisma.InputJsonValue, editedKeys: [], taxCodes: codes, returnForm: form } });
      out.created.push(s.country); continue;
    }
    if (pack.status === "VERIFIED") { out.kept.push(s.country); continue; }
    const cur = readPackValues(pack.values);
    const merged: PackValues = { ...cur };
    for (const [k, e] of Object.entries(values)) if (!pack.editedKeys.includes(k)) merged[k] = e;
    // Коды страны (слайс KZ): посев кладёт их, пока их не правили руками.
    const codesChanged = !!codes && !pack.editedKeys.includes("tax_codes") && JSON.stringify(readTaxCodes(pack.taxCodes)) !== JSON.stringify(readTaxCodes(s.taxCodes));
    // Шаблон декларации (слайс LA) — так же: пока его не правили руками.
    const formChanged = !!form && !pack.editedKeys.includes("return_form") && JSON.stringify(readReturnForm(pack.returnForm)) !== JSON.stringify(readReturnForm(s.returnForm));
    if (JSON.stringify(merged) === JSON.stringify(cur) && !codesChanged && !formChanged) { out.kept.push(s.country); continue; }
    await db.countryPack.update({ where: { country: s.country }, data: { values: merged as Prisma.InputJsonValue, checkedOn: s.checkedOn, ...(codesChanged ? { taxCodes: codes } : {}), ...(formChanged ? { returnForm: form } : {}) } });
    out.updated.push(s.country);
  }
  return out;
}

/** Метод монет новой организации — из пакета её страны, если он там назван. */
export async function packCryptoMethod(db: PrismaClient | Prisma.TransactionClient, country: string | null): Promise<"FIFO" | "AVERAGE" | null> {
  const v = readPackValues((await readPack(db, country))?.values).crypto_method?.value;
  return v === "FIFO" || v === "AVERAGE" ? v : null;
}

export function ruleJson(r: RuleView, locale = "en") {
  return {
    key: r.def.key, group: r.def.group, type: r.def.type, options: r.def.options ?? null,
    hint: r.hint ? { value: r.hint.value, source: r.hint.source ?? null, note: r.hint.note ? r.hint.note[locale] ?? r.hint.note.en ?? null : null } : null,
    own: r.own ? { value: r.own.value, note: r.own.note, set_by: r.own.setBy, set_at: r.own.setAt.toISOString() } : null,
    effective: r.effective, from: r.from,
  };
}
export { valueToText, readNote };
