import type { Employee, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import type { Bracket } from "../country/params.js";
import { readRules } from "../country/rules.js";
import { parseDate } from "./journal.js";
import { Dec, parseAmount, places, sum } from "./money.js";
import { FIELDS, activeIn, baseGross, computeLine, lineProblem, monthEnd, type Field, type PayrollRates } from "./payroll-rules.js";
import { PostError, dateGuard, periodClosed, postEntry, reverseEntry, type EntryInput, type PostFail } from "./post.js";
import { applyChart } from "./routes.js";
import { fiatDecimals } from "./units.js";

// Зарплата (слайс LJ). Работник, ведомость месяца, проведение одной проводкой, выплата
// и уплата взносов своими проводками. Расчёт — оценка по правилам страны, которую человек
// проверяет и правит; своей арифметики денег ведомость не держит — всё в журнале.

type Tx = Prisma.TransactionClient;
export type PayFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string, line?: number, detail?: string): PayFail => ({ ok: false, status, code, line, detail });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;

class PayAbort extends Error { constructor(readonly f: PayFail) { super(f.code); } }
const abort = (status: number, code: string, detail?: string) => new PayAbort(no(status, code, undefined, detail));
function fromErr(e: unknown): PayFail {
  if (e instanceof PayAbort) return e.f;
  if (e instanceof PostError) { const f: PostFail = e.fail; return no(f.status, f.code, f.line, f.detail); }
  throw e;
}

/** Правила зарплаты организации: своё значение, иначе подсказка пакета страны. */
export async function payrollRates(db: PrismaClient, tenant: Tenant): Promise<PayrollRates & { from: Record<string, "own" | "pack" | "none"> }> {
  const book = await readRules(db, tenant);
  const get = (k: string) => book.rules.find((r) => r.def.key === k);
  const from: Record<string, "own" | "pack" | "none"> = {};
  const val = (k: string) => { const r = get(k); from[k] = r?.from ?? "none"; return r?.effective ?? null; };
  const currency = book.pack?.currency ?? null;
  const sameMoney = !currency || currency === tenant.baseCurrency;
  const money = (k: string) => { const v = val(k); return v !== null && sameMoney ? new Dec(String(v)) : null; };
  const brackets = val("payroll_tax_brackets") as Bracket[] | null;
  const mode = val("payroll_tax_mode");
  return {
    siEmployee: (val("payroll_si_employee") as number | null) ?? null,
    siEmployer: (val("payroll_si_employer") as number | null) ?? null,
    ceiling: money("payroll_si_ceiling"),
    floor: money("payroll_si_floor"),
    taxMode: mode === "brackets" && brackets && sameMoney ? "brackets" : "manual",
    brackets: sameMoney ? brackets : null,
    perYear: (val("payroll_salaries_per_year") as number | null) ?? 12,
    currency,
    from,
  };
}

// ── Работники ──────────────────────────────────────────────────────────────

export type EmployeeInput = {
  name?: string; position?: string; startDate?: unknown; endDate?: unknown; payType?: string;
  grossMonthly?: unknown; hourlyRate?: unknown; iban?: string; taxId?: string; socialNo?: string; note?: string; byName?: string;
};

function readEmployee(b: EmployeeInput, dp: number, partial: boolean) {
  const out: Prisma.EmployeeUncheckedUpdateInput = {};
  if (!partial || b.name !== undefined) {
    const name = (b.name ?? "").trim();
    if (!name || name.length > 200) return no(400, "name_required");
    out.name = name;
  }
  if (b.position !== undefined) out.position = b.position.trim().slice(0, 120) || null;
  if (!partial || b.startDate !== undefined) {
    const d = parseDate(b.startDate);
    if (!d) return no(400, "start_date_invalid");
    out.startDate = new Date(d);
  }
  if (b.endDate !== undefined) {
    if (b.endDate === "" || b.endDate === null) out.endDate = null;
    else { const d = parseDate(b.endDate); if (!d) return no(400, "end_date_invalid"); out.endDate = new Date(d); }
  }
  if (!partial || b.payType !== undefined) {
    if (b.payType !== "MONTHLY" && b.payType !== "HOURLY") return no(400, "pay_type_invalid");
    out.payType = b.payType;
  }
  const money = (raw: unknown, code: string) => {
    const v = parseAmount(typeof raw === "string" ? raw.replace(/\s/g, "").replace(",", ".") : raw);
    if (!v || v.lte(0) || places(v) > dp) return no(400, code);
    return v;
  };
  if (b.grossMonthly !== undefined && b.grossMonthly !== "") { const v = money(b.grossMonthly, "gross_invalid"); if (!(v instanceof Dec)) return v; out.grossMonthly = v; }
  if (b.hourlyRate !== undefined && b.hourlyRate !== "") { const v = money(b.hourlyRate, "hourly_rate_invalid"); if (!(v instanceof Dec)) return v; out.hourlyRate = v; }
  if (b.iban !== undefined) {
    const v = b.iban.replace(/\s/g, "").toUpperCase();
    if (v && !IBAN.test(v)) return no(400, "iban_invalid");
    out.iban = v || null;
  }
  for (const k of ["taxId", "socialNo", "note"] as const) if (b[k] !== undefined) out[k] = (b[k] ?? "").trim().slice(0, k === "note" ? 500 : 40) || null;
  return out;
}

export async function createEmployee(db: PrismaClient, tenant: Tenant, actor: Actor, b: EmployeeInput) {
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  const r = readEmployee(b, fiatDecimals(tenant.baseCurrency), false);
  if ("ok" in r) return r;
  if (r.payType === "MONTHLY" && !r.grossMonthly) return no(400, "gross_invalid");
  if (r.payType === "HOURLY" && !r.hourlyRate) return no(400, "hourly_rate_invalid");
  if (r.endDate && (r.endDate as Date) < (r.startDate as Date)) return no(400, "end_before_start");
  const row = await db.$transaction(async (tx) => {
    const { employeeSeq } = await tx.tenant.update({ where: { id: tenant.id }, data: { employeeSeq: { increment: 1 } }, select: { employeeSeq: true } });
    const cp = await tx.counterparty.create({ data: { tenantId: tenant.id, kind: "EMPLOYEE", name: r.name as string, taxId: (r.taxId as string | null) ?? null } });
    const e = await tx.employee.create({ data: { ...(r as Prisma.EmployeeUncheckedCreateInput), tenantId: tenant.id, number: employeeSeq, counterpartyId: cp.id, createdByName: b.byName ?? null } });
    await audit(tx, actor, "EMPLOYEE_CREATED", tenant.id, { name: b.byName, employee: e.id, number: employeeSeq });
    return e;
  });
  return { ok: true as const, employee: row };
}

export async function updateEmployee(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, b: EmployeeInput) {
  const e = await db.employee.findFirst({ where: { id, tenantId: tenant.id } });
  if (!e) return no(404, "not_found");
  const r = readEmployee(b, fiatDecimals(tenant.baseCurrency ?? "EUR"), true);
  if ("ok" in r) return r;
  const start = (r.startDate as Date | undefined) ?? e.startDate;
  const end = r.endDate === undefined ? e.endDate : (r.endDate as Date | null);
  if (end && end < start) return no(400, "end_before_start");
  const row = await db.$transaction(async (tx) => {
    const x = await tx.employee.update({ where: { id }, data: r });
    if (r.name) await tx.counterparty.update({ where: { id: e.counterpartyId }, data: { name: r.name as string } });
    await audit(tx, actor, "EMPLOYEE_UPDATED", tenant.id, { name: b.byName, employee: id });
    return x;
  });
  return { ok: true as const, employee: row };
}

export const listEmployees = (db: PrismaClient, tenantId: string) =>
  db.employee.findMany({ where: { tenantId }, orderBy: [{ endDate: { sort: "desc", nulls: "first" } }, { number: "asc" }] });

export function employeeView(e: Employee) {
  const s = (d: Dec | null) => (d == null ? null : d.toString());
  return {
    id: e.id, number: e.number, name: e.name, position: e.position, start_date: iso(e.startDate), end_date: e.endDate ? iso(e.endDate) : null,
    pay_type: e.payType, gross_monthly: s(e.grossMonthly), hourly_rate: s(e.hourlyRate), iban: e.iban, tax_id: e.taxId, social_no: e.socialNo,
    note: e.note, counterparty: e.counterpartyId,
  };
}

// ── Ведомость ─────────────────────────────────────────────────────────────

const RUN_INCLUDE = { lines: { include: { employee: true }, orderBy: { employee: { number: "asc" } } } } satisfies Prisma.PayrollRunInclude;
export type RunFull = Prisma.PayrollRunGetPayload<{ include: typeof RUN_INCLUDE }>;

export const readRun = (db: PrismaClient | Tx, tenantId: string, month: string) =>
  db.payrollRun.findUnique({ where: { tenantId_month: { tenantId, month } }, include: RUN_INCLUDE });
export const listRuns = (db: PrismaClient, tenantId: string) =>
  db.payrollRun.findMany({ where: { tenantId }, orderBy: { month: "desc" }, take: 60, include: RUN_INCLUDE });

const keepOf = (l: { manual: string[] } & Record<Field, Dec>) =>
  Object.fromEntries(FIELDS.filter((f) => l.manual.includes(f)).map((f) => [f, l[f]])) as Partial<Record<Field, Dec>>;

/**
 * Черновик ведомости за месяц: завести, если нет, и пересчитать строки, не тронутые руками.
 * Новые работники месяца добавляются, ушедшие до месяца — убираются.
 */
export async function draftRun(db: PrismaClient, tenant: Tenant, actor: Actor, month: string, byName?: string) {
  if (!MONTH.test(month)) return no(400, "month_invalid");
  if (month > today().slice(0, 7)) return no(400, "month_future");
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  const dp = fiatDecimals(tenant.baseCurrency);
  const rates = await payrollRates(db, tenant);
  const emps = (await db.employee.findMany({ where: { tenantId: tenant.id } })).filter((e) => activeIn(iso(e.startDate), e.endDate ? iso(e.endDate) : null, month));
  try {
    const run = await db.$transaction(async (tx) => {
      let r = await readRun(tx, tenant.id, month);
      if (r && r.status !== "DRAFT") throw abort(409, "run_posted");
      if (!r) {
        await tx.payrollRun.create({ data: { tenantId: tenant.id, month, createdByName: byName ?? null } });
        await audit(tx, actor, "PAYROLL_DRAFTED", tenant.id, { name: byName, month });
        r = await readRun(tx, tenant.id, month);
      }
      const runId = r!.id;
      const ids = new Set(emps.map((e) => e.id));
      await tx.payrollLine.deleteMany({ where: { runId, employeeId: { notIn: [...ids] } } });
      for (const e of emps) {
        const cur = r!.lines.find((l) => l.employeeId === e.id);
        const keep = cur ? keepOf(cur) : {};
        const gross = baseGross({ ...e, startDate: iso(e.startDate), endDate: e.endDate ? iso(e.endDate) : null }, month, cur?.hours ?? null, dp);
        const n = computeLine(gross, rates, dp, keep);
        const data = { gross: n.gross, siEmployee: n.siEmployee, tax: n.tax, net: n.net, siEmployer: n.siEmployer };
        if (cur) await tx.payrollLine.update({ where: { id: cur.id }, data });
        else await tx.payrollLine.create({ data: { runId, employeeId: e.id, ...data } });
      }
      const { from, ...snap } = rates;
      await tx.payrollRun.update({ where: { id: runId }, data: { rates: JSON.parse(JSON.stringify({ ...snap, from })) } });
      return readRun(tx, tenant.id, month);
    });
    return { ok: true as const, run: run! };
  } catch (e) {
    return fromErr(e);
  }
}

/** Поправить строку черновика: часы, зарплату, взносы, налог. Пустое поле — вернуть расчёт по правилам. */
export async function editLine(db: PrismaClient, tenant: Tenant, actor: Actor, month: string, employeeId: string, b: { hours?: unknown } & Partial<Record<Field, unknown>> & { byName?: string }) {
  const run = await readRun(db, tenant.id, month);
  if (!run) return no(404, "not_found");
  if (run.status !== "DRAFT") return no(409, "run_posted");
  const line = run.lines.find((l) => l.employeeId === employeeId);
  if (!line) return no(404, "not_found");
  const dp = fiatDecimals(tenant.baseCurrency!);
  const num = (raw: unknown, maxDp: number) => {
    const v = parseAmount(typeof raw === "string" ? raw.replace(/\s/g, "").replace(",", ".") : raw);
    return v && !v.isNeg() && places(v) <= maxDp ? v : null;
  };
  let hours = line.hours;
  if (b.hours !== undefined) {
    if (b.hours === "" || b.hours === null) hours = null;
    else { const v = num(b.hours, 2); if (!v || v.gt(744)) return no(400, "hours_invalid"); hours = v; }
  }
  const manual = new Set(line.manual);
  const keep: Partial<Record<Field, Dec>> = keepOf(line);
  for (const f of FIELDS) {
    if (b[f] === undefined) continue;
    if (b[f] === "" || b[f] === null) { manual.delete(f); delete keep[f]; continue; }
    const v = num(b[f], dp);
    if (!v) return no(400, `${f}_invalid`);
    manual.add(f); keep[f] = v;
  }
  const rates = await payrollRates(db, tenant);
  const e = line.employee;
  const gross = baseGross({ ...e, startDate: iso(e.startDate), endDate: e.endDate ? iso(e.endDate) : null }, month, hours, dp);
  const n = computeLine(gross, rates, dp, keep);
  const p = lineProblem(n); if (p) return no(400, p);
  const row = await db.$transaction(async (tx) => {
    const x = await tx.payrollLine.update({ where: { id: line.id }, data: { hours, gross: n.gross, siEmployee: n.siEmployee, tax: n.tax, net: n.net, siEmployer: n.siEmployer, manual: [...manual] } });
    await audit(tx, actor, "PAYROLL_LINE_EDITED", tenant.id, { name: b.byName, month, employee: employeeId });
    return x;
  });
  return { ok: true as const, line: row };
}

export function runTotals(run: RunFull) {
  const s = (k: Field | "net") => sum(run.lines.map((l) => l[k]));
  return { gross: s("gross"), siEmployee: s("siEmployee"), tax: s("tax"), net: s("net"), siEmployer: s("siEmployer") };
}

const MEMO = {
  post: { en: "Payroll for {m}", ru: "Зарплата за {m}" },
  pay: { en: "Salaries paid for {m}", ru: "Выплата зарплаты за {m}" },
  dues: { en: "Social insurance and wage tax paid for {m}", ru: "Уплата взносов и налога с зарплаты за {m}" },
} as const;
export const payMemo = (k: keyof typeof MEMO, locale: string, m: string) => MEMO[k][locale === "ru" ? "ru" : "en"].replace("{m}", m);

type PostLine = EntryInput["lines"][number];

/** Строки проводки ведомости: расходы — против долга работникам, фондам и налоговой. */
export function runEntryLines(run: RunFull, memo: string): PostLine[] {
  const t = runTotals(run);
  const out: PostLine[] = [];
  const add = (l: Omit<PostLine, "amount"> & { amount: Dec }) => { if (l.amount.gt(0)) out.push({ ...l, amount: l.amount.toString() } as PostLine); };
  add({ accountKey: "salaries", side: "D", amount: t.gross, memo } as never);
  add({ accountKey: "salaries_social", side: "D", amount: t.siEmployer, memo } as never);
  for (const l of run.lines) add({ accountKey: "payroll", side: "C", amount: l.net, counterparty: l.employee.counterpartyId, memo: `${memo} · ${l.employee.name}`.slice(0, 300) } as never);
  add({ accountKey: "payroll_social", side: "C", amount: t.siEmployee.plus(t.siEmployer), memo } as never);
  add({ accountKey: "payroll_tax", side: "C", amount: t.tax, memo } as never);
  return out;
}

const postDate = (month: string) => { const end = monthEnd(month); const now = today(); return end < now ? end : now; };

export async function postRun(db: PrismaClient, tenant: Tenant, actor: Actor, month: string, byName?: string) {
  const run = await readRun(db, tenant.id, month);
  if (!run) return no(404, "not_found");
  if (run.status !== "DRAFT") return no(409, "run_posted");
  if (!run.lines.length) return no(409, "run_empty");
  for (const l of run.lines) {
    const p = lineProblem(l); if (p) return no(400, p, undefined, l.employee.name);
    if (l.gross.isZero()) return no(400, "gross_zero", undefined, l.employee.name);
  }
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  const memo = payMemo("post", tenant.locale, month);
  try {
    const out = await db.$transaction(async (tx) => {
      const won = await tx.payrollRun.updateMany({ where: { id: run.id, status: "DRAFT" }, data: { status: "POSTED", postedAt: new Date(), postedByName: byName ?? null } });
      if (!won.count) throw abort(409, "run_posted");
      const r = await postEntry(db, tenant, actor, { date: postDate(month), memo, docRef: { kind: "PAYROLL", id: run.id }, lines: runEntryLines(run, memo) } as EntryInput, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "PAYROLL_POSTED", tenant.id, { name: byName, month, net: runTotals(run).net.toString() });
      await tx.payrollRun.update({ where: { id: run.id }, data: { entryId: r.entry.id } });
      return readRun(tx, tenant.id, month);
    });
    return { ok: true as const, run: out! };
  } catch (e) {
    return fromErr(e);
  }
}

/** Отменить проведение: сторно, ведомость снова черновик. Только пока ничего не выплачено. */
export async function unpostRun(db: PrismaClient, tenant: Tenant, actor: Actor, month: string, b: { reason: string; byName?: string }) {
  const reason = (b.reason ?? "").trim();
  if (reason.length < 3) return no(400, "reason_required");
  const run = await readRun(db, tenant.id, month);
  if (!run) return no(404, "not_found");
  if (run.status !== "POSTED" || !run.entryId) return no(409, "run_not_posted");
  if (run.payEntryId || run.duesEntryId) return no(409, "run_paid");
  try {
    const out = await db.$transaction(async (tx) => {
      const won = await tx.payrollRun.updateMany({ where: { id: run.id, status: "POSTED", payEntryId: null, duesEntryId: null }, data: { status: "DRAFT", entryId: null, postedAt: null, postedByName: null } });
      if (!won.count) throw abort(409, "run_paid");
      const r = await reverseEntry(db, tenant, actor, run.entryId!, { memo: `${payMemo("post", tenant.locale, month)} · storno` }, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "PAYROLL_UNPOSTED", tenant.id, { name: b.byName, month, reason: reason.slice(0, 500) });
      return readRun(tx, tenant.id, month);
    });
    return { ok: true as const, run: out! };
  } catch (e) {
    return fromErr(e);
  }
}

/**
 * Выплатить зарплату (`what: "net"`) или уплатить взносы и налог (`what: "dues"`) одной
 * проводкой с денежного счёта в валюте учёта. Каждое — один раз на ведомость.
 */
export async function payRun(db: PrismaClient, tenant: Tenant, actor: Actor, month: string, b: { what: "net" | "dues"; moneyAccount: string; date?: unknown; byName?: string }) {
  const run = await readRun(db, tenant.id, month);
  if (!run) return no(404, "not_found");
  if (run.status !== "POSTED") return no(409, "run_not_posted");
  const date = b.date === undefined || b.date === "" ? today() : parseDate(b.date);
  if (!date) return no(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return no(400, dg);
  const money = await db.moneyAccount.findFirst({ where: { id: b.moneyAccount, tenantId: tenant.id, archivedAt: null } });
  if (!money) return no(400, "money_account_unknown");
  if (money.unit !== tenant.baseCurrency) return no(400, "money_account_currency");
  if (await periodClosed(db, tenant.id, date)) return no(409, "period_closed");
  const t = runTotals(run);
  const memo = payMemo(b.what === "net" ? "pay" : "dues", tenant.locale, month);
  const lines: PostLine[] = [];
  if (b.what === "net") {
    for (const l of run.lines) if (l.net.gt(0)) lines.push({ accountKey: "payroll", side: "D", amount: l.net.toString(), counterparty: l.employee.counterpartyId, memo: `${memo} · ${l.employee.name}`.slice(0, 300) } as PostLine);
    lines.push({ moneyAccount: money.id, side: "C", amount: t.net.toString(), memo } as PostLine);
  } else {
    const si = t.siEmployee.plus(t.siEmployer);
    if (si.gt(0)) lines.push({ accountKey: "payroll_social", side: "D", amount: si.toString(), memo } as PostLine);
    if (t.tax.gt(0)) lines.push({ accountKey: "payroll_tax", side: "D", amount: t.tax.toString(), memo } as PostLine);
    lines.push({ moneyAccount: money.id, side: "C", amount: si.plus(t.tax).toString(), memo } as PostLine);
  }
  if (lines.length < 2) return no(409, "nothing_to_pay");
  const field = b.what === "net" ? "payEntryId" : "duesEntryId";
  try {
    const out = await db.$transaction(async (tx) => {
      const won = await tx.payrollRun.updateMany({ where: { id: run.id, status: "POSTED", [field]: null }, data: { [field]: "pending" } });
      if (!won.count) throw abort(409, "already_paid");
      const r = await postEntry(db, tenant, actor, { date, memo, externalId: `payroll:${run.id}:${b.what}`, docRef: { kind: "PAYROLL", id: run.id }, lines } as EntryInput, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await tx.payrollRun.update({ where: { id: run.id }, data: { [field]: r.entry.id } });
      await audit(tx, actor, b.what === "net" ? "PAYROLL_PAID" : "PAYROLL_DUES_PAID", tenant.id, { name: b.byName, month, amount: lines.at(-1)!.amount });
      return readRun(tx, tenant.id, month);
    });
    return { ok: true as const, run: out! };
  } catch (e) {
    return fromErr(e);
  }
}

export function runView(run: RunFull) {
  const s = (d: Dec | null) => (d == null ? null : d.toString());
  const t = runTotals(run);
  return {
    id: run.id, month: run.month, status: run.status, entry: run.entryId, pay_entry: run.payEntryId, dues_entry: run.duesEntryId,
    posted_at: run.postedAt?.toISOString() ?? null, rates: run.rates,
    totals: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.toString()])),
    lines: run.lines.map((l) => ({
      employee: l.employeeId, name: l.employee.name, number: l.employee.number, hours: s(l.hours), gross: l.gross.toString(), si_employee: l.siEmployee.toString(),
      tax: l.tax.toString(), net: l.net.toString(), si_employer: l.siEmployer.toString(), manual: l.manual,
    })),
  };
}
