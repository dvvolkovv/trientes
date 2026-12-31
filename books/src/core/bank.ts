import type { BankLine, BankStatement, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { decodeStatement, normIban, parseStatement, type BankFormat } from "./bank-parse.js";
import { bankMemo, candidates, dedupKeys, fileHash, postLines, sureMatch, type Candidate, type OpenInvoice } from "./bank-rules.js";
import { invoiceState, payInvoice, reversePayment, type InvFail } from "./invoices.js";
import { Dec, sum } from "./money.js";
import { PostError, dateGuard, postEntry, reverseEntry, type EntryInput } from "./post.js";
import { accountBalance, applyChart, createMoneyAccount } from "./routes.js";
import { isFiat } from "./units.js";

// Банковские выписки и сверка (шаг 5, слайс KJ): служба, которую зовут и API организации,
// и панель. Загрузка только разбирает файл в строки — в журнале ничего не появляется.
// Разнесение строки идёт существующими дверями: оплата счёта (`payInvoice`) или проводка
// (`postEntry`); отмена разнесения — их же сторно. Своей арифметики денег у выписки нет.

type Tx = Prisma.TransactionClient;
export type BankFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string, detail?: string): BankFail => ({ ok: false, status, code, detail });
const iso = (d: Date) => d.toISOString().slice(0, 10);

export const MAX_STATEMENT_BYTES = 2 * 1024 * 1024;
export const REASON_MAX = 300;

function fromPost(e: unknown): BankFail {
  if (e instanceof PostError) return { ok: false, status: e.fail.status, code: e.fail.code, line: e.fail.line, detail: e.fail.detail };
  throw e;
}

// ── Банковские счета ───────────────────────────────────────────────────────

export async function listBankAccounts(db: PrismaClient, tenantId: string) {
  const rows = await db.moneyAccount.findMany({ where: { tenantId, kind: "BANK", archivedAt: null }, orderBy: { createdAt: "asc" } });
  const out = [];
  for (const m of rows) {
    const [last, open] = await Promise.all([
      db.bankStatement.findFirst({ where: { moneyAccountId: m.id }, orderBy: [{ toDate: "desc" }, { importedAt: "desc" }], select: { id: true, toDate: true, closingBalance: true } }),
      db.bankLine.count({ where: { moneyAccountId: m.id, status: "OPEN" } }),
    ]);
    out.push({ id: m.id, name: m.name, unit: m.unit, iban: m.iban, bank: m.bankName, balance: await accountBalance(db, m.accountId), last, open });
  }
  return out;
}

export async function createBankAccount(db: PrismaClient, tenant: Tenant, actor: Actor, b: { name: string; unit?: string; iban?: string; bankName?: string; byName?: string }) {
  const name = b.name.trim();
  if (!name || name.length > 120) return no(400, "bank_name_required");
  const unit = (b.unit || tenant.baseCurrency || "").trim().toUpperCase();
  if (!isFiat(unit)) return no(400, "unit_must_be_fiat");
  let iban: string | undefined;
  if (b.iban && b.iban.trim()) {
    const v = normIban(b.iban);
    if (!v) return no(400, "iban_invalid");
    iban = v;
  }
  const m = await db.$transaction((tx) => createMoneyAccount(tx, tenant.id, tenant.locale, actor, { kind: "BANK", name, unit, iban, bankName: b.bankName?.trim().slice(0, 120) || undefined, byName: b.byName }));
  return { ok: true as const, money_account: m.row.id };
}

// ── Загрузка выписки ───────────────────────────────────────────────────────

export type ImportInput = { moneyAccount: string; file: Uint8Array | string; format?: BankFormat; byName: string };

export async function importStatement(db: PrismaClient, tenant: Tenant, actor: Actor, b: ImportInput) {
  const money = await db.moneyAccount.findFirst({ where: { id: b.moneyAccount, tenantId: tenant.id } });
  if (!money) return no(404, "money_account_unknown");
  if (money.kind !== "BANK") return no(400, "not_bank_account");
  if (money.archivedAt) return no(400, "money_account_archived");
  const bytes = typeof b.file === "string" ? new TextEncoder().encode(b.file) : b.file;
  if (!bytes.length) return no(400, "file_empty");
  if (bytes.length > MAX_STATEMENT_BYTES) return no(413, "file_too_large");
  const hash = fileHash(bytes);
  const seen = await db.bankStatement.findUnique({ where: { moneyAccountId_fileHash: { moneyAccountId: money.id, fileHash: hash } }, select: { id: true } });
  if (seen) return no(409, "already_imported", seen.id);
  const st = parseStatement(decodeStatement(bytes), b.format);
  if ("code" in st) return no(400, `statement_${st.code}`, st.detail);
  if (st.unit !== money.unit) return no(400, "statement_unit_mismatch", st.unit);
  if (money.iban && st.iban && money.iban !== st.iban) return no(400, "statement_iban_mismatch", st.iban);
  const keys = dedupKeys(st.lines);
  const have = new Set((await db.bankLine.findMany({ where: { moneyAccountId: money.id, dedupKey: { in: keys } }, select: { dedupKey: true } })).map((l) => l.dedupKey));
  const fresh = st.lines.map((l, i) => ({ l, key: keys[i] })).filter((x) => !have.has(x.key));
  const dates = st.lines.map((l) => l.bookingDate).sort();
  const from = st.openingDate ?? dates[0] ?? st.closingDate;
  const to = st.closingDate ?? dates[dates.length - 1] ?? st.openingDate;
  try {
    const row = await db.$transaction(async (tx) => {
      const s = await tx.bankStatement.create({
        data: {
          tenantId: tenant.id, moneyAccountId: money.id, format: st.format, fileHash: hash, ref: st.ref, iban: st.iban, unit: st.unit,
          fromDate: from ? new Date(from) : null, toDate: to ? new Date(to) : null,
          openingBalance: st.openingBalance, openingDate: st.openingDate ? new Date(st.openingDate) : null,
          closingBalance: st.closingBalance, closingDate: st.closingDate ? new Date(st.closingDate) : null,
          lineCount: fresh.length, duplicateCount: st.lines.length - fresh.length, importedBy: b.byName,
        },
      });
      if (fresh.length) {
        await tx.bankLine.createMany({
          data: fresh.map(({ l, key }, i) => ({
            tenantId: tenant.id, statementId: s.id, moneyAccountId: money.id, n: i + 1,
            bookingDate: new Date(l.bookingDate), valueDate: l.valueDate ? new Date(l.valueDate) : null,
            amount: l.amount, unit: st.unit, counterName: l.counterName, counterIban: l.counterIban,
            remittance: l.remittance, endToEnd: l.endToEnd, bankRef: l.bankRef, dedupKey: key,
          })),
        });
      }
      await audit(tx, actor, "BANK_STATEMENT_IMPORTED", tenant.id, { name: b.byName, statement: s.id, money: money.id, format: st.format, lines: fresh.length, duplicates: st.lines.length - fresh.length });
      return s;
    });
    return { ok: true as const, statement: row, lines: fresh.length, duplicates: st.lines.length - fresh.length };
  } catch (e) {
    // Две загрузки одного файла разом: вторая упирается в уникальность отпечатка или строк.
    if ((e as { code?: string }).code === "P2002") {
      const again = await db.bankStatement.findUnique({ where: { moneyAccountId_fileHash: { moneyAccountId: money.id, fileHash: hash } }, select: { id: true } });
      return no(409, "already_imported", again?.id);
    }
    throw e;
  }
}

/** Удалить выписку можно, пока по ней ничего не разнесено (ошибка загрузки, не тот файл). */
export async function deleteStatement(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, byName: string) {
  const st = await db.bankStatement.findFirst({ where: { id, tenantId: tenant.id } });
  if (!st) return no(404, "not_found");
  const r = await db.$transaction(async (tx) => {
    const decided = await tx.bankLine.count({ where: { statementId: st.id, status: { in: ["MATCHED", "POSTED"] } } });
    if (decided) return false;
    await tx.bankStatement.delete({ where: { id: st.id } });
    await audit(tx, actor, "BANK_STATEMENT_DELETED", tenant.id, { name: byName, statement: st.id, money: st.moneyAccountId });
    return true;
  });
  return r ? { ok: true as const } : no(409, "statement_has_decisions");
}

// ── Сопоставление ──────────────────────────────────────────────────────────

/** Открытые выставленные счета организации с остатком долга — то, с чем сверяем. */
export async function openInvoices(db: PrismaClient | Tx, tenantId: string, unit: string): Promise<OpenInvoice[]> {
  const rows = await db.invoice.findMany({
    where: { tenantId, status: "ISSUED", unit },
    include: { counterparty: { select: { name: true } }, payments: { select: { amount: true, reversedAt: true } } },
  });
  const out: OpenInvoice[] = [];
  for (const r of rows) {
    const st = invoiceState(r);
    if (!st.due || st.due.lte(0)) continue;
    out.push({ id: r.id, kind: r.kind, number: r.number, supplierRef: r.supplierRef, counterpartyName: r.counterparty.name, unit: r.unit, due: st.due, date: iso(r.date) });
  }
  return out;
}

export function lineCandidates(l: Pick<BankLine, "amount" | "unit" | "remittance" | "counterName" | "endToEnd">, open: OpenInvoice[]): Candidate[] {
  return candidates({ amount: l.amount, unit: l.unit, remittance: l.remittance, counterName: l.counterName, endToEnd: l.endToEnd }, open);
}

async function claim(db: PrismaClient, tenantId: string, id: string, status: "MATCHED" | "POSTED" | "IGNORED", byName: string) {
  const won = await db.bankLine.updateMany({ where: { id, tenantId, status: "OPEN" }, data: { status, tries: { increment: 1 }, decidedBy: byName, decidedAt: new Date() } });
  return won.count === 1;
}
async function release(db: PrismaClient, id: string) {
  await db.bankLine.update({ where: { id }, data: { status: "OPEN", invoiceId: null, invoicePaymentId: null, entryId: null, account: null, ignoreReason: null, decidedBy: null, decidedAt: null } });
}

/** Строка выписки — оплата счёта: та же дверь, что ручная оплата, сумма и дата — банка. */
export async function matchLine(db: PrismaClient, tenant: Tenant, actor: Actor, lineId: string, invoiceId: string, byName: string): Promise<{ ok: true } | BankFail | InvFail> {
  const line = await db.bankLine.findFirst({ where: { id: lineId, tenantId: tenant.id } });
  if (!line) return no(404, "not_found");
  if (line.status !== "OPEN") return no(409, "line_decided");
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, tenantId: tenant.id }, select: { id: true, kind: true } });
  if (!inv) return no(400, "invoice_unknown");
  if ((inv.kind === "SALE") !== line.amount.gt(0)) return no(400, "direction_mismatch");
  if (!(await claim(db, tenant.id, line.id, "MATCHED", byName))) return no(409, "line_decided");
  const tries = line.tries + 1;
  const r = await payInvoice(db, tenant, actor, inv.id, {
    moneyAccount: line.moneyAccountId, amount: line.amount.abs().toString(), date: iso(line.bookingDate),
    externalId: `bank:${line.id}:${tries}`, byName,
  });
  if (!r.ok) { await release(db, line.id); return r; }
  await db.bankLine.update({ where: { id: line.id }, data: { invoiceId: inv.id, invoicePaymentId: r.payment.id } });
  await audit(db, actor, "BANK_LINE_MATCHED", tenant.id, { name: byName, line: line.id, invoice: inv.id, payment: r.payment.id });
  return { ok: true };
}

/** Счёт плана, на который строку можно провести «мимо счетов»: не денежный и без своей единицы. */
export async function postableAccounts(db: PrismaClient | Tx, tenantId: string) {
  const [accs, money] = await Promise.all([
    db.account.findMany({ where: { tenantId, postable: true, archivedAt: null, unit: null }, orderBy: { code: "asc" } }),
    db.moneyAccount.findMany({ where: { tenantId }, select: { accountId: true } }),
  ]);
  const moneyIds = new Set(money.map((m) => m.accountId));
  return accs.filter((a) => !moneyIds.has(a.id));
}

export type PostInput = { account: string; counterparty?: string; memo?: string; byName: string };

/** Провести строку на счёт плана: комиссия банка, проценты, налог, перевод между своими. */
export async function postLine(db: PrismaClient, tenant: Tenant, actor: Actor, lineId: string, b: PostInput): Promise<{ ok: true } | BankFail> {
  const line = await db.bankLine.findFirst({ where: { id: lineId, tenantId: tenant.id } });
  if (!line) return no(404, "not_found");
  if (line.status !== "OPEN") return no(409, "line_decided");
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  const dg = dateGuard(iso(line.bookingDate)); if (dg) return no(400, dg);
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  const acc = (await postableAccounts(db, tenant.id)).find((a) => a.code === b.account);
  if (!acc) return no(400, "post_account_invalid");
  let counterparty: string | undefined;
  if (b.counterparty) {
    const cp = await db.counterparty.findFirst({ where: { id: b.counterparty, tenantId: tenant.id, archivedAt: null } });
    if (!cp) return no(400, "counterparty_unknown");
    counterparty = cp.id;
  }
  if (!(await claim(db, tenant.id, line.id, "POSTED", b.byName))) return no(409, "line_decided");
  const memo = (b.memo ?? "").trim().slice(0, 300) || bankMemo(tenant.locale, line);
  const entry: EntryInput = {
    date: iso(line.bookingDate), memo, externalId: `bank:${line.id}:post:${line.tries + 1}`,
    docRef: { kind: "BANK_LINE", id: line.id },
    lines: postLines(line.amount, line.moneyAccountId, acc.code, memo, counterparty),
  } as EntryInput;
  try {
    const r = await postEntry(db, tenant, actor, entry);
    if (!r.ok) { await release(db, line.id); return r; }
    await db.bankLine.update({ where: { id: line.id }, data: { entryId: r.entry.id, account: acc.code } });
    await audit(db, actor, "BANK_LINE_POSTED", tenant.id, { name: b.byName, line: line.id, account: acc.code, entry: r.entry.id });
    return { ok: true };
  } catch (e) {
    await release(db, line.id);
    return fromPost(e);
  }
}

/** Пропустить строку: она уже в учёте другим путём (перенос с Trientes, касса) — с причиной. */
export async function ignoreLine(db: PrismaClient, tenant: Tenant, actor: Actor, lineId: string, b: { reason: string; byName: string }): Promise<{ ok: true } | BankFail> {
  const reason = (b.reason ?? "").trim();
  if (reason.length < 3) return no(400, "reason_required");
  const line = await db.bankLine.findFirst({ where: { id: lineId, tenantId: tenant.id }, select: { id: true, status: true } });
  if (!line) return no(404, "not_found");
  if (!(await claim(db, tenant.id, line.id, "IGNORED", b.byName))) return no(409, "line_decided");
  await db.bankLine.update({ where: { id: line.id }, data: { ignoreReason: reason.slice(0, REASON_MAX) } });
  await audit(db, actor, "BANK_LINE_IGNORED", tenant.id, { name: b.byName, line: line.id, reason: reason.slice(0, REASON_MAX) });
  return { ok: true };
}

/**
 * Вернуть строку в несопоставленные: оплата и проводка гасятся своим же сторно — датой
 * строки, иначе книга на дату выписки помнила бы ошибочное разнесение.
 */
export async function undoLine(db: PrismaClient, tenant: Tenant, actor: Actor, lineId: string, byName: string): Promise<{ ok: true } | BankFail | InvFail> {
  const line = await db.bankLine.findFirst({ where: { id: lineId, tenantId: tenant.id } });
  if (!line) return no(404, "not_found");
  if (line.status === "OPEN") return no(409, "line_open");
  if (line.status === "MATCHED" && line.invoiceId && line.invoicePaymentId) {
    const pay = await db.invoicePayment.findUnique({ where: { id: line.invoicePaymentId }, select: { reversedAt: true } });
    if (pay && !pay.reversedAt) {
      const r = await reversePayment(db, tenant, actor, line.invoiceId, line.invoicePaymentId, byName, iso(line.bookingDate));
      if (!r.ok) return r;
    }
  }
  if (line.status === "POSTED" && line.entryId) {
    const already = await db.entry.findFirst({ where: { reversesId: line.entryId }, select: { id: true } });
    if (!already) {
      const r = await reverseEntry(db, tenant, actor, line.entryId, { date: iso(line.bookingDate), externalId: `bank:${line.id}:post:${line.tries}:rev` });
      if (!r.ok) return r;
    }
  }
  const won = await db.bankLine.updateMany({ where: { id: line.id, status: line.status }, data: { status: "OPEN", invoiceId: null, invoicePaymentId: null, entryId: null, account: null, ignoreReason: null, decidedBy: null, decidedAt: null } });
  if (!won.count) return no(409, "line_decided");
  await audit(db, actor, "BANK_LINE_UNDONE", tenant.id, { name: byName, line: line.id, was: line.status });
  return { ok: true };
}

/** «Принять уверенные»: только единственный сильный кандидат (номер или имя плюс полная сумма). */
export async function autoMatch(db: PrismaClient, tenant: Tenant, actor: Actor, statementId: string, byName: string) {
  const st = await db.bankStatement.findFirst({ where: { id: statementId, tenantId: tenant.id } });
  if (!st) return no(404, "not_found");
  const lines = await db.bankLine.findMany({ where: { statementId: st.id, status: "OPEN" }, orderBy: { n: "asc" } });
  const open = await openInvoices(db, tenant.id, st.unit);
  let matched = 0, failed = 0;
  for (const l of lines) {
    const sure = sureMatch(lineCandidates(l, open));
    if (!sure) continue;
    const r = await matchLine(db, tenant, actor, l.id, sure.invoice.id, byName);
    if (r.ok) { matched++; sure.invoice.due = sure.invoice.due.minus(l.amount.abs()); } else failed++;
  }
  return { ok: true as const, matched, failed };
}

// ── Чтение и сверка ────────────────────────────────────────────────────────

/** Сальдо денежного счёта по книге на конец дня (проводки до даты включительно). */
export async function bookBalanceAt(db: PrismaClient | Tx, accountId: string, date: string): Promise<Dec> {
  const g = await db.line.groupBy({ by: ["side"], where: { accountId, date: { lte: new Date(date) } }, _sum: { amount: true } });
  let v = new Dec(0);
  for (const r of g) { const a = new Dec(r._sum.amount ?? 0); v = r.side === "D" ? v.plus(a) : v.minus(a); }
  return v;
}

export const STATEMENT_INCLUDE = {
  moneyAccount: { select: { id: true, name: true, unit: true, iban: true, accountId: true } },
  lines: { orderBy: { n: "asc" } },
} satisfies Prisma.BankStatementInclude;
export type StatementFull = Prisma.BankStatementGetPayload<{ include: typeof STATEMENT_INCLUDE }>;

export function readStatement(db: PrismaClient, tenantId: string, id: string) {
  return db.bankStatement.findFirst({ where: { id, tenantId }, include: STATEMENT_INCLUDE });
}

export async function listStatements(db: PrismaClient, tenantId: string, moneyAccountId?: string, take = 50) {
  const rows = await db.bankStatement.findMany({
    where: { tenantId, ...(moneyAccountId ? { moneyAccountId } : {}) },
    orderBy: [{ toDate: "desc" }, { importedAt: "desc" }], take,
    include: { moneyAccount: { select: { name: true } } },
  });
  const open = await db.bankLine.groupBy({ by: ["statementId"], where: { statementId: { in: rows.map((r) => r.id) }, status: "OPEN" }, _count: { _all: true } });
  const byId = new Map(open.map((o) => [o.statementId, o._count._all]));
  return rows.map((r) => ({ row: r, open: byId.get(r.id) ?? 0 }));
}

/**
 * Сверка: остаток по выписке на конец периода против книги на ту же дату; отдельно —
 * сумма ещё не разнесённых строк (сколько разницы закроет разнесение) и разрыв с
 * предыдущей выпиской того же счёта.
 */
export async function reconcile(db: PrismaClient, st: StatementFull) {
  const openLines = st.lines.filter((l) => l.status === "OPEN");
  const openSum = sum(openLines.map((l) => l.amount));
  const at = st.closingDate ? iso(st.closingDate) : st.toDate ? iso(st.toDate) : null;
  const book = at ? await bookBalanceAt(db, st.moneyAccount.accountId, at) : null;
  const diff = book && st.closingBalance ? st.closingBalance.minus(book) : null;
  let gap: Dec | null = null;
  if (st.openingBalance && st.fromDate) {
    const prev = await db.bankStatement.findFirst({
      where: { moneyAccountId: st.moneyAccountId, id: { not: st.id }, closingBalance: { not: null }, toDate: { lte: st.fromDate } },
      orderBy: [{ toDate: "desc" }, { importedAt: "desc" }], select: { closingBalance: true },
    });
    if (prev?.closingBalance) gap = st.openingBalance.minus(prev.closingBalance);
  }
  const counts = { open: 0, matched: 0, posted: 0, ignored: 0 };
  for (const l of st.lines) counts[l.status.toLowerCase() as keyof typeof counts]++;
  return { at, book, diff, openSum, openCount: openLines.length, explained: diff ? diff.minus(openSum) : null, gap, counts };
}

export function lineView(l: BankLine) {
  return {
    id: l.id, n: l.n, booking_date: iso(l.bookingDate), value_date: l.valueDate ? iso(l.valueDate) : null,
    amount: l.amount.toString(), unit: l.unit, counter_name: l.counterName, counter_iban: l.counterIban,
    remittance: l.remittance, end_to_end: l.endToEnd, bank_ref: l.bankRef, status: l.status,
    invoice: l.invoiceId, payment: l.invoicePaymentId, entry: l.entryId, account: l.account,
    ignore_reason: l.ignoreReason, decided_by: l.decidedBy, decided_at: l.decidedAt?.toISOString() ?? null,
  };
}

export function statementView(st: BankStatement, rec?: Awaited<ReturnType<typeof reconcile>>) {
  const s = (d: Dec | null | undefined) => (d == null ? null : d.toString());
  const d = (v: Date | null) => (v ? iso(v) : null);
  return {
    id: st.id, money_account: st.moneyAccountId, format: st.format, ref: st.ref, iban: st.iban, unit: st.unit,
    from: d(st.fromDate), to: d(st.toDate), opening_balance: s(st.openingBalance), opening_date: d(st.openingDate),
    closing_balance: s(st.closingBalance), closing_date: d(st.closingDate),
    lines: st.lineCount, duplicates: st.duplicateCount, imported_by: st.importedBy, imported_at: st.importedAt.toISOString(),
    ...(rec ? {
      reconciliation: {
        at: rec.at, book_balance: s(rec.book), difference: s(rec.diff), open_lines: rec.openCount, open_sum: rec.openSum.toString(),
        unexplained: s(rec.explained), gap_with_previous: s(rec.gap), counts: rec.counts,
      },
    } : {}),
  };
}
