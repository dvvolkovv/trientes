import { Prisma, type PrismaClient, type Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import type { Rate } from "./params.js";
import { readRules } from "./rules.js";
import { deriveTaxCodes, effectiveTaxCodes, parseTaxCode, readTaxCodes, reportAsProblem, type EffectiveCode, type TaxCode } from "./tax-codes.js";

// Налоговые коды (слайс KZ): чтение и запись. Правила — в `tax-codes.ts`.

type Db = PrismaClient | Prisma.TransactionClient;
export type CodeFail = { ok: false; status: number; code: string };

export type TaxCodeBook = {
  country: string | null;
  /** Коды страны названы пакетом — или выведены из её ставок, или их нет вовсе. */
  packSource: "pack" | "derived" | "none";
  codes: EffectiveCode[];
};

/** Ставки страны, которые действуют у организации: своё значение сильнее подсказки. */
async function effectiveRates(db: PrismaClient, tenant: Tenant): Promise<Rate[]> {
  const book = await readRules(db, tenant);
  const r = book.rules.find((x) => x.def.key === "vat_rates")?.effective;
  return Array.isArray(r) ? (r as Rate[]) : [];
}

export async function readTaxCodeBook(db: PrismaClient, tenant: Tenant): Promise<TaxCodeBook> {
  const [pack, own] = await Promise.all([
    tenant.country ? db.countryPack.findUnique({ where: { country: tenant.country }, select: { taxCodes: true } }) : null,
    db.tenantTaxCode.findMany({ where: { tenantId: tenant.id }, orderBy: { code: "asc" } }),
  ]);
  let packCodes = readTaxCodes(pack?.taxCodes);
  let packSource: TaxCodeBook["packSource"] = packCodes.length ? "pack" : "none";
  if (!packCodes.length) {
    packCodes = deriveTaxCodes(await effectiveRates(db, tenant));
    if (packCodes.length) packSource = "derived";
  }
  return {
    country: tenant.country, packSource,
    codes: effectiveTaxCodes(packCodes, packSource === "derived", own.map((o) => ({ code: o.code, data: o.data, disabled: o.disabled }))),
  };
}

/** Свой код: завести или поправить. Код страны с тем же именем им перекрывается. */
export async function setOwnTaxCode(db: PrismaClient, tenant: Tenant, actor: Actor, raw: unknown, byName?: string): Promise<{ ok: true; code: string } | CodeFail> {
  const p = parseTaxCode(raw);
  if (!p.ok) return { ok: false, status: 400, code: p.code };
  const c = p.value;
  if (c.reportAs) {
    const book = await readTaxCodeBook(db, tenant);
    // Код с тем же именем, что у страны, сам и есть этот код — подмена ему не нужна.
    if (book.codes.some((x) => x.code === c.code && x.from_ !== "own")) return { ok: false, status: 400, code: "tax_code_report_as_invalid" };
    const bad = reportAsProblem(c, book.codes);
    if (bad) return { ok: false, status: 400, code: bad };
  }
  await db.$transaction(async (tx) => {
    await tx.tenantTaxCode.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: c.code } },
      create: { tenantId: tenant.id, code: c.code, data: c as unknown as Prisma.InputJsonValue, setBy: byName ?? null },
      update: { data: c as unknown as Prisma.InputJsonValue, disabled: false, setBy: byName ?? null, setAt: new Date() },
    });
    await audit(tx, actor, "TAX_CODE_SET", tenant.id, { code: c.code, kind: c.kind, rate: c.rate, ...(c.reportAs ? { reportAs: c.reportAs } : {}), ...(byName ? { name: byName } : {}) });
  });
  return { ok: true, code: c.code };
}

/**
 * Отключить или вернуть код. Свой код отключается у себя; код страны — строкой без
 * своего содержания. Включить код страны — убрать эту строку.
 */
export async function setTaxCodeDisabled(db: PrismaClient, tenant: Tenant, actor: Actor, code: string, disabled: boolean, byName?: string): Promise<{ ok: true } | CodeFail> {
  const key = code.trim().toUpperCase();
  const book = await readTaxCodeBook(db, tenant);
  const c = book.codes.find((x) => x.code === key);
  if (!c) return { ok: false, status: 404, code: "tax_code_unknown" };
  await db.$transaction(async (tx) => {
    const row = await tx.tenantTaxCode.findUnique({ where: { tenantId_code: { tenantId: tenant.id, code: key } } });
    if (row?.data) await tx.tenantTaxCode.update({ where: { id: row.id }, data: { disabled, setBy: byName ?? null, setAt: new Date() } });
    else if (disabled) await tx.tenantTaxCode.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: key } },
      create: { tenantId: tenant.id, code: key, disabled: true, setBy: byName ?? null },
      update: { disabled: true, setBy: byName ?? null, setAt: new Date() },
    });
    else if (row) await tx.tenantTaxCode.delete({ where: { id: row.id } });
    await audit(tx, actor, disabled ? "TAX_CODE_DISABLED" : "TAX_CODE_ENABLED", tenant.id, { code: key, ...(byName ? { name: byName } : {}) });
  });
  return { ok: true };
}

/**
 * Убрать свой код. Если он перекрывал код страны — снова действует код страны. Строки,
 * уже проведённые с этим кодом, остаются с ним: код у строки — снимок.
 */
export async function deleteOwnTaxCode(db: PrismaClient, tenant: Tenant, actor: Actor, code: string, byName?: string): Promise<{ ok: true } | CodeFail> {
  const key = code.trim().toUpperCase();
  const del = await db.tenantTaxCode.deleteMany({ where: { tenantId: tenant.id, code: key, data: { not: Prisma.DbNull } } });
  if (!del.count) return { ok: false, status: 404, code: "tax_code_unknown" };
  await audit(db, actor, "TAX_CODE_DELETED", tenant.id, { code: key, ...(byName ? { name: byName } : {}) });
  return { ok: true };
}

/** Платформа: коды страны целиком. Правка снимает подпись консультанта (правило KM). */
export async function setPackTaxCodes(db: PrismaClient, actor: Actor, country: string, raw: unknown[], byName?: string): Promise<{ ok: true; count: number } | CodeFail & { index?: number }> {
  const cc = country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return { ok: false, status: 400, code: "country_invalid" };
  const pack = await db.countryPack.findUnique({ where: { country: cc } });
  if (!pack) return { ok: false, status: 404, code: "not_found" };
  const codes: TaxCode[] = [];
  for (let i = 0; i < raw.length; i++) {
    const p = parseTaxCode(raw[i]);
    if (!p.ok) return { ok: false, status: 400, code: p.code, index: i };
    if (codes.some((c) => c.code === p.value.code)) return { ok: false, status: 400, code: "tax_code_duplicate", index: i };
    codes.push(p.value);
  }
  await db.countryPack.update({
    where: { country: cc },
    data: {
      taxCodes: codes.length ? (codes as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      editedKeys: [...new Set([...pack.editedKeys, "tax_codes"])], editedAt: new Date(), editedBy: byName ?? null,
      status: "DRAFT", verifiedBy: null, verifiedAt: null,
    },
  });
  await audit(db, actor, "COUNTRY_PACK_EDITED", null, { country: cc, key: "tax_codes", count: codes.length, ...(byName ? { name: byName } : {}) });
  return { ok: true, count: codes.length };
}

/** Коды для проверки строк проводки: чтение внутри транзакции записи. */
export async function taxCodesFor(db: Db, tenant: Tenant): Promise<EffectiveCode[]> {
  // Правила страны читаются обычным клиентом: транзакция тут только читает.
  return (await readTaxCodeBook(db as PrismaClient, tenant)).codes;
}

export function taxCodeJson(c: EffectiveCode, locale: string) {
  return {
    code: c.code, kind: c.kind, direction: c.direction, rate: c.rate, from: c.from ?? null, to: c.to ?? null,
    name: c.name[locale] ?? c.name.en ?? null, names: c.name, source: c.source ?? null,
    origin: c.from_, disabled: c.disabled, overrides_pack: c.overridesPack, report_as: c.reportAs ?? null,
  };
}
