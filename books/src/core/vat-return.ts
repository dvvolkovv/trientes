import { Prisma, type PrismaClient, type Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { readTaxCodeBook } from "../country/tax-code-book.js";
import { reportAsMap } from "../country/tax-codes.js";
import { applyReportAs, fillReturnForm, formCodes, parseReturnForm, readReturnForm, type FilledForm, type ReturnForm } from "../country/return-form.js";
import { Dec } from "./money.js";
import { readVatReport, type VatReport } from "./vat.js";
import type { VatPeriod } from "./vat-rules.js";

// Декларация НДС по форме страны (слайс LA): чтение. Правила — в `country/return-form.ts`.

export type VatReturn = {
  form: ReturnForm | null;
  /** Пакет страны подписан консультантом — иначе форма наша подсказка. */
  verified: boolean;
  report: VatReport;
  filled: FilledForm | null;
  /** Коды формы, которых у организации нет (отключены или нет вовсе): их графы всегда ноль. */
  missingCodes: string[];
  /** Итог формы минус «к уплате» сводки: не ноль — часть оборотов в графы не попала. */
  gap: Dec | null;
};

export async function readVatReturn(db: PrismaClient, tenant: Tenant, period: VatPeriod, locale = "en"): Promise<VatReturn> {
  const report = await readVatReport(db, tenant, period, locale);
  // Закрытый период — форма и коды на день закрытия (слайс LD), а не нынешние.
  const snap = report.snapshot;
  let form: ReturnForm | null, verified: boolean, codes;
  if (snap) {
    form = snap.returnForm; verified = snap.returnFormVerified; codes = snap.taxCodes;
  } else {
    const [pack, book] = await Promise.all([
      tenant.country ? db.countryPack.findUnique({ where: { country: tenant.country }, select: { returnForm: true, status: true } }) : null,
      readTaxCodeBook(db, tenant),
    ]);
    form = readReturnForm(pack?.returnForm); verified = pack?.status === "VERIFIED"; codes = book.codes;
  }
  if (!form) return { form: null, verified: false, report, filled: null, missingCodes: [], gap: null };
  const aliases = reportAsMap(codes);
  const filled = fillReturnForm(form, applyReportAs(report.summary.codes, aliases));
  const live = new Set(codes.filter((c) => !c.disabled).map((c) => c.code));
  // Код страны, в который считается живой свой код, у формы есть, даже если отключён.
  for (const c of codes) if (!c.disabled && c.reportAs && aliases.has(c.code)) live.add(c.reportAs);
  const missingCodes = formCodes(form).filter((c) => !live.has(c));
  return { form, verified, report, filled, missingCodes, gap: filled.result.value.minus(report.summary.payable) };
}

const sv = (d: Dec | null) => (d === null ? null : d.toString());

export function vatReturnJson(r: VatReturn, locale = "en") {
  if (!r.form || !r.filled) return { form: null };
  const f = r.filled;
  return {
    form: { key: r.form.key, version: r.form.version, source: r.form.source ?? null, name: r.form.name[locale] ?? r.form.name.en ?? null, verified: r.verified },
    period: r.report.period.key, from: r.report.period.from, to: r.report.period.to,
    sections: r.form.sections.map((s) => ({
      name: s.name[locale] ?? s.name.en ?? null,
      boxes: s.boxes.map((b) => {
        const v = f.boxes.get(b.id)!;
        return { id: b.id, kz: b.kz ?? null, kz_tax: b.kzTax ?? null, line: b.line ?? null, name: b.name[locale] ?? b.name.en ?? null, base: sv(v.base), tax: sv(v.tax), from_books: !!(b.base || b.tax), result: !!b.result };
      }),
    })),
    result: { box: f.result.id, value: f.result.value.toString() },
    summary_payable: r.report.summary.payable.toString(),
    gap: sv(r.gap),
    unmapped: f.unmapped.map((u) => ({ code: u.code, direction: u.direction, part: u.part, amount: u.amount.toString() })),
    uncoded_tax_lines: r.report.summary.uncoded,
    missing_codes: r.missingCodes,
    rules_at: r.report.snapshot?.takenAt ?? null,
  };
}

/** Платформа: шаблон формы страны. Правка снимает подпись консультанта (правило KM). */
export async function setPackReturnForm(db: PrismaClient, actor: Actor, country: string, raw: unknown, byName?: string): Promise<{ ok: true; key: string | null } | { ok: false; status: number; code: string; at?: string }> {
  const cc = country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return { ok: false, status: 400, code: "country_invalid" };
  const pack = await db.countryPack.findUnique({ where: { country: cc } });
  if (!pack) return { ok: false, status: 404, code: "not_found" };
  let form: ReturnForm | null = null;
  if (raw !== null) {
    const p = parseReturnForm(raw);
    if (!p.ok) return { ok: false, status: 400, code: p.code, ...(p.at ? { at: p.at } : {}) };
    form = p.value;
  }
  await db.countryPack.update({
    where: { country: cc },
    data: {
      returnForm: form ? (form as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      editedKeys: [...new Set([...pack.editedKeys, "return_form"])], editedAt: new Date(), editedBy: byName ?? null,
      status: "DRAFT", verifiedBy: null, verifiedAt: null,
    },
  });
  await audit(db, actor, "COUNTRY_PACK_EDITED", null, { country: cc, key: "return_form", form: form?.key ?? null, ...(byName ? { name: byName } : {}) });
  return { ok: true, key: form?.key ?? null };
}
