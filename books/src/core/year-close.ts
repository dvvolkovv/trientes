import type { PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { Dec } from "./money.js";
import { PostError, postEntry, reverseEntry, type EntryInput } from "./post.js";
import { applyChart, trialBalance } from "./routes.js";

// Закрытие года (слайс KY). Год — календарный: обороты доходов и расходов за год одной
// проводкой 31 декабря уходят на «Нераспределённую прибыль» (32). Проводка помечена
// `closingYear`, и отчёт о прибылях и убытках её не считает; баланс — считает, и незакрытого
// результата после неё нет. Открыть год обратно — сторно той же датой, с той же пометкой.
//
// Финансового года, не совпадающего с календарным, нет: правило страны и выбор организации,
// и выдать календарный год за чужой финансовый было бы неправдой в отчётности.

export type YearFail = { ok: false; status: number; code: string };
const no = (status: number, code: string): YearFail => ({ ok: false, status, code });
export const YEAR_RE = /^\d{4}$/;
const yearEnd = (y: number) => `${y}-12-31`;

export type PnlMove = { code: string; type: string; debit: string; credit: string; postable: boolean };
export type YearLine = { account: string; side: "D" | "C"; amount: string };

/**
 * Строки закрытия: каждый счёт доходов и расходов с ненулевым оборотом за год — обратной
 * стороной на его сумму, разница — на нераспределённую прибыль. Нулевой год — пусто.
 */
export function yearCloseLines(rows: readonly PnlMove[], retainedCode: string): { lines: YearLine[]; result: Dec } {
  const lines: YearLine[] = [];
  let result = new Dec(0); // кредит минус дебет: прибыль — плюс
  for (const r of rows) {
    if (!r.postable || (r.type !== "INCOME" && r.type !== "EXPENSE")) continue;
    const move = new Dec(r.debit).minus(r.credit);
    if (move.isZero()) continue;
    lines.push({ account: r.code, side: move.isPos() ? "C" : "D", amount: move.abs().toString() });
    result = result.minus(move);
  }
  if (!lines.length) return { lines, result };
  if (!result.isZero()) lines.push({ account: retainedCode, side: result.isPos() ? "C" : "D", amount: result.abs().toString() });
  return { lines, result };
}

/** Живая проводка закрытия года — закрытие, у которого нет сторно. */
export async function liveClosing(db: PrismaClient, tenantId: string, year: number) {
  return db.entry.findFirst({ where: { tenantId, closingYear: year, reversesId: null, reversedBy: null } });
}

export async function closeYear(db: PrismaClient, tenant: Tenant, actor: Actor, b: { year: unknown; byName?: string }) {
  const y = typeof b.year === "number" ? b.year : YEAR_RE.test(String(b.year)) ? Number(b.year) : NaN;
  if (!Number.isInteger(y) || y < 2000) return no(400, "year_invalid");
  const today = new Date().toISOString().slice(0, 10);
  if (yearEnd(y) >= today) return no(400, "year_not_ended");
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  const retained = await db.account.findFirst({ where: { tenantId: tenant.id, systemKey: "retained" } });
  if (!retained) return no(409, "retained_missing");
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
      if (await tx.entry.findFirst({ where: { tenantId: tenant.id, closingYear: y, reversesId: null, reversedBy: null } })) throw new PostError({ ok: false, status: 409, code: "year_already_closed" });
      const tb = await trialBalance(db, tenant.id, `${y}-01-01`, yearEnd(y), undefined, undefined, { excludeClosing: true });
      const { lines, result } = yearCloseLines(tb.accounts, retained.code);
      if (!lines.length) throw new PostError({ ok: false, status: 409, code: "nothing_to_close" });
      const tries = await tx.entry.count({ where: { tenantId: tenant.id, closingYear: y } });
      const memo = tenant.locale === "ru" ? `Закрытие ${y} года` : `Year-end closing ${y}`;
      const r = await postEntry(db, tenant, actor, {
        date: yearEnd(y), memo, externalId: `yearclose:${y}:${tries}`, docRef: { kind: "YEAR_CLOSE", id: String(y) }, lines,
      } as EntryInput, tx, { yearClose: true });
      if (!r.ok) throw new PostError(r);
      await tx.entry.update({ where: { id: r.entry.id }, data: { closingYear: y } });
      await audit(tx, actor, "YEAR_CLOSED", tenant.id, { name: b.byName, year: y, result: result.toString(), lines: lines.length });
      return { ok: true as const, year: y, entryId: r.entry.id, result: result.toString() };
    });
  } catch (e) {
    if (e instanceof PostError) return no(e.fail.status, e.fail.code);
    throw e;
  }
}

export async function reopenYear(db: PrismaClient, tenant: Tenant, actor: Actor, b: { year: unknown; reason: string; byName?: string }) {
  const y = YEAR_RE.test(String(b.year)) ? Number(b.year) : NaN;
  if (!Number.isInteger(y)) return no(400, "year_invalid");
  const reason = (b.reason ?? "").trim();
  if (reason.length < 3) return no(400, "reason_required");
  const live = await liveClosing(db, tenant.id, y);
  if (!live) return no(409, "year_not_closed");
  try {
    return await db.$transaction(async (tx) => {
      const memo = tenant.locale === "ru" ? `Отмена закрытия ${y} года: ${reason}` : `Year-end closing ${y} reopened: ${reason}`;
      const r = await reverseEntry(db, tenant, actor, live.id, { date: yearEnd(y), memo: memo.slice(0, 500), externalId: `yearclose:${y}:${live.id}:rev` }, tx, { yearClose: true });
      if (!r.ok) throw new PostError(r);
      await tx.entry.update({ where: { id: r.entry.id }, data: { closingYear: y } });
      await audit(tx, actor, "YEAR_REOPENED", tenant.id, { name: b.byName, year: y, reason: reason.slice(0, 500) });
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof PostError) return no(e.fail.status, e.fail.code);
    throw e;
  }
}

/** Годы с проводками, завершившиеся: закрыт ли, результат года (без закрывающих проводок). */
export async function yearList(db: PrismaClient, tenantId: string) {
  const first = await db.entry.findFirst({ where: { tenantId }, orderBy: { date: "asc" }, select: { date: true } });
  if (!first) return [];
  const thisYear = new Date().getUTCFullYear();
  const out: { year: number; closed: boolean; result: string; closedAt: Date | null }[] = [];
  for (let y = thisYear - 1; y >= first.date.getUTCFullYear(); y--) {
    const tb = await trialBalance(db, tenantId, `${y}-01-01`, yearEnd(y), undefined, undefined, { excludeClosing: true });
    const { result } = yearCloseLines(tb.accounts, "32");
    const live = await liveClosing(db, tenantId, y);
    out.push({ year: y, closed: !!live, result: result.toString(), closedAt: live?.createdAt ?? null });
  }
  return out;
}
