import type { PrismaClient, Tenant } from "@prisma/client";
import { z } from "zod";
import { audit, type Actor } from "../audit.js";
import { Dec } from "./money.js";
import { fiatDecimals } from "./units.js";
import { invoiceTotals, type Totals } from "./invoice-rules.js";
import { readInvoice } from "./invoices.js";
import { buildCii, buildZugferdPdf } from "./zugferd.js";
import {
  buildEInvoice, einvoiceBlock, parseEndpoint, ZERO_CATEGORIES,
  type EBlock, type EInput, type EProfile, type ZeroCategory,
} from "./einvoice.js";

// Электронный счёт (слайс LG): откуда берутся стороны счёта и где лежат поля, которых у
// счёта и контрагента до сих пор не было. Продавец — реквизиты организации (SAF-T, KT) плюс
// `einvoiceSettings`; покупатель — контрагент; номер покупателя и категория строк 0 % —
// у самого счёта, иначе номер покупателя по умолчанию у контрагента.

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));

export const sellerSettingsBody = z.object({
  contactName: text(100),
  contactPhone: text(40),
  contactEmail: z.string().trim().max(200).optional().transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "email_invalid"),
  endpoint: text(210),
  moneyAccountId: text(40),
});

export const buyerBody = z.object({
  street: text(200),
  postalCode: text(20),
  city: text(100),
  country: z.string().trim().toUpperCase().optional().transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[A-Z]{2}$/.test(v), "country_invalid"),
  taxId: text(40),
  endpoint: text(210),
  buyerReference: text(100),
});

export const invoiceEBody = z.object({
  buyerReference: text(100),
  zeroCategory: z.enum(["Z", "E", "AE", "K", "G"]).optional().nullable(),
  zeroReason: text(300),
});

type SellerSettings = { contactName: string | null; contactPhone: string | null; contactEmail: string | null; endpointScheme: string | null; endpointId: string | null; moneyAccountId: string | null };
type InvoiceE = { buyerReference: string | null; zero: { category: ZeroCategory; reason: string | null } | null };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Негодная запись читается как «не задано»: форма её перезапишет. */
export function readSellerSettings(raw: unknown): SellerSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    contactName: str(o.contactName), contactPhone: str(o.contactPhone), contactEmail: str(o.contactEmail),
    endpointScheme: str(o.endpointScheme), endpointId: str(o.endpointId), moneyAccountId: str(o.moneyAccountId),
  };
}

export function readInvoiceE(raw: unknown): InvoiceE {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const z = o.zero && typeof o.zero === "object" ? (o.zero as Record<string, unknown>) : null;
  const cat = z && ZERO_CATEGORIES.includes(z.category as ZeroCategory) ? (z.category as ZeroCategory) : null;
  return { buyerReference: str(o.buyerReference), zero: cat ? { category: cat, reason: str(z!.reason) } : null };
}

type Fail = { ok: false; code: string };

export async function saveSellerSettings(db: PrismaClient, tenant: Tenant, actor: Actor, input: unknown, byName?: string | null): Promise<{ ok: true } | Fail> {
  const p = sellerSettingsBody.safeParse(input ?? {});
  if (!p.success) return { ok: false, code: p.error.issues[0]?.message ?? "invalid" };
  const b = p.data;
  const ep = b.endpoint ? parseEndpoint(b.endpoint) : null;
  if (b.endpoint && !ep) return { ok: false, code: "endpoint_invalid" };
  if (b.moneyAccountId) {
    const m = await db.moneyAccount.findFirst({ where: { id: b.moneyAccountId, tenantId: tenant.id, archivedAt: null }, select: { iban: true } });
    if (!m) return { ok: false, code: "money_unknown" };
    if (!m.iban) return { ok: false, code: "money_no_iban" };
  }
  const value: SellerSettings = {
    contactName: b.contactName, contactPhone: b.contactPhone, contactEmail: b.contactEmail,
    endpointScheme: ep?.scheme ?? null, endpointId: ep?.id ?? null, moneyAccountId: b.moneyAccountId,
  };
  await db.tenant.update({ where: { id: tenant.id }, data: { einvoiceSettings: value } });
  await audit(db, actor, "EINVOICE_SETTINGS_SET", tenant.id, { name: byName ?? undefined });
  return { ok: true };
}

export async function saveBuyer(db: PrismaClient, tenant: Tenant, actor: Actor, counterpartyId: string, input: unknown, byName?: string | null): Promise<{ ok: true } | Fail> {
  const p = buyerBody.safeParse(input ?? {});
  if (!p.success) return { ok: false, code: p.error.issues[0]?.message ?? "invalid" };
  const b = p.data;
  const ep = b.endpoint ? parseEndpoint(b.endpoint) : null;
  if (b.endpoint && !ep) return { ok: false, code: "endpoint_invalid" };
  const cp = await db.counterparty.findFirst({ where: { id: counterpartyId, tenantId: tenant.id }, select: { id: true } });
  if (!cp) return { ok: false, code: "not_found" };
  await db.counterparty.update({
    where: { id: cp.id },
    data: {
      street: b.street, postalCode: b.postalCode, city: b.city, country: b.country, taxId: b.taxId,
      endpointScheme: ep?.scheme ?? null, endpointId: ep?.id ?? null, buyerReference: b.buyerReference,
    },
  });
  await audit(db, actor, "COUNTERPARTY_EINVOICE_SET", tenant.id, { counterparty: cp.id, name: byName ?? undefined });
  return { ok: true };
}

export async function saveInvoiceE(db: PrismaClient, tenant: Tenant, actor: Actor, invoiceId: string, input: unknown, byName?: string | null): Promise<{ ok: true } | Fail> {
  const p = invoiceEBody.safeParse(input ?? {});
  if (!p.success) return { ok: false, code: p.error.issues[0]?.message ?? "invalid" };
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, tenantId: tenant.id }, select: { id: true, kind: true } });
  if (!inv) return { ok: false, code: "not_found" };
  if (inv.kind !== "SALE") return { ok: false, code: "not_sale" };
  const b = p.data;
  const value: InvoiceE = { buyerReference: b.buyerReference, zero: b.zeroCategory ? { category: b.zeroCategory, reason: b.zeroReason } : null };
  await db.invoice.update({ where: { id: inv.id }, data: { einvoice: value } });
  await audit(db, actor, "INVOICE_EINVOICE_SET", tenant.id, { invoice: inv.id, name: byName ?? undefined });
  return { ok: true };
}

export type EPrepared =
  | { ok: false; code: "not_found" }
  | { ok: true; blocks: EBlock[]; input: EInput | null; hasZero: boolean; invoiceE: InvoiceE; seller: SellerSettings; number: number | null };

/**
 * Всё, что нужно файлу, одним чтением: стороны, итоги, что мешает. Итоги — той же
 * `invoiceTotals`, что карточка счёта и проводка выставления: второй арифметики нет.
 */
export async function prepareEInvoice(db: PrismaClient, tenant: Tenant, invoiceId: string, profile: EProfile): Promise<EPrepared> {
  const inv = await readInvoice(db, tenant.id, invoiceId);
  if (!inv) return { ok: false, code: "not_found" };
  const invoiceE = readInvoiceE(inv.einvoice);
  const seller = readSellerSettings(tenant.einvoiceSettings);
  const hasZero = inv.lines.some((l) => l.taxPercent.isZero());
  const head: EBlock[] = [];
  if (inv.kind !== "SALE") head.push("not_sale");
  if (inv.status !== "ISSUED" || !inv.number) head.push("not_issued");
  const cp = await db.counterparty.findUnique({ where: { id: inv.counterpartyId } });
  const money = seller.moneyAccountId
    ? await db.moneyAccount.findFirst({ where: { id: seller.moneyAccountId, tenantId: tenant.id, archivedAt: null }, select: { iban: true, name: true } })
    : null;
  const origin = inv.creditOfId ? await db.invoice.findUnique({ where: { id: inv.creditOfId }, select: { number: true, date: true } }) : null;
  const tot = invoiceTotals(inv.lines.map((l) => ({ n: l.n, description: l.description, qty: l.qty, price: l.price, taxPercent: l.taxPercent })), inv.pricesIncludeTax, fiatDecimals(inv.unit));
  const T = "code" in tot ? null : (tot as Totals);
  const base: Omit<EInput, "net" | "tax" | "gross" | "byRate" | "lines" | "number"> = {
    profile, isCredit: inv.isCredit,
    creditOf: origin?.number ? { number: origin.number, date: origin.date.toISOString().slice(0, 10) } : null,
    date: inv.date.toISOString().slice(0, 10), dueDate: inv.dueDate.toISOString().slice(0, 10),
    unit: inv.unit, note: inv.note,
    buyerReference: invoiceE.buyerReference ?? cp?.buyerReference ?? null,
    zero: invoiceE.zero,
    seller: {
      name: tenant.name, legalName: tenant.legalName, regNo: tenant.registrationNumber, taxId: tenant.taxNumber,
      street: tenant.street, city: tenant.city, postalCode: tenant.postalCode, country: tenant.country,
      contactName: seller.contactName, contactPhone: seller.contactPhone, contactEmail: seller.contactEmail,
      endpointScheme: seller.endpointScheme, endpointId: seller.endpointId,
      iban: money?.iban ?? null, accountName: money?.name ?? null,
    },
    buyer: {
      name: cp?.name ?? "", regNo: cp?.regNo, taxId: cp?.taxId, street: cp?.street, city: cp?.city,
      postalCode: cp?.postalCode, country: cp?.country, endpointScheme: cp?.endpointScheme, endpointId: cp?.endpointId,
    },
  };
  const blocks = [...head, ...einvoiceBlock({ ...base, lines: inv.lines })];
  const input: EInput | null = T && !head.length
    ? {
        ...base, number: inv.number!,
        lines: inv.lines.map((l, i) => ({ n: l.n, description: l.description, qty: new Dec(l.qty), taxPercent: new Dec(l.taxPercent), net: T.lines[i].net })),
        net: T.net, tax: T.tax, gross: T.gross, byRate: T.byRate,
      }
    : null;
  return { ok: true, blocks, input, hasZero, invoiceE, seller, number: inv.number };
}

/** Готовый файл или список того, чего не хватает. */
export async function einvoiceFile(db: PrismaClient, tenant: Tenant, invoiceId: string, profile: EProfile) {
  const p = await prepareEInvoice(db, tenant, invoiceId, profile);
  if (!p.ok) return p;
  if (p.blocks.length || !p.input) return { ok: false as const, code: "einvoice_incomplete" as const, blocks: p.blocks };
  const base = { ok: true as const, number: p.input.number, isCredit: p.input.isCredit };
  if (profile === "zugferd") {
    const pdf = await buildZugferdPdf(p.input, buildCii(p.input));
    return { ...base, contentType: "application/pdf", ext: "pdf", body: Buffer.from(pdf) };
  }
  return { ...base, contentType: "application/xml; charset=utf-8", ext: "xml", body: buildEInvoice(p.input) };
}

/** Имя файла: `invoice-17-xrechnung.xml`, `credit-note-3-zugferd.pdf`. */
export const einvoiceFileName = (f: { isCredit: boolean; number: number; ext: string }, profile: EProfile) =>
  `${f.isCredit ? "credit-note" : "invoice"}-${f.number}-${profile}.${f.ext}`;
