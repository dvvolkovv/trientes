import { Prisma, type PrismaClient, type Tenant } from "@prisma/client";
import { takeRulesSnapshot } from "../country/snapshot.js";
import { audit, type Actor } from "../audit.js";
import {
  CHECK_KEYS, FLOW_SECTIONS, MONTH_RE, cashFlowByAccount, flowSectionOf, monthBounds, moneyTotal, openItemsOf,
  type CheckItem, type FlowSection,
} from "./close-rules.js";
import { readCryptoBook } from "./crypto.js";
import { listAssets, previewMonth } from "./fixed-assets.js";
import { Dec, sum } from "./money.js";
import { fiatDecimals } from "./units.js";

// Закрытие месяца и движение денег (слайс KP). Одна дверь на API и панель: месяц закрывают
// только здесь, лист проверки считается здесь же, и экран читает ту же функцию, что
// действие, — кнопка «закрыть» не разойдётся с тем, что проверит сервер.

export type CloseFail = { ok: false; status: number; code: string };
const fail = (status: number, code: string): CloseFail => ({ ok: false, status, code });
const thisMonth = () => new Date().toISOString().slice(0, 7);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** Что обычно забывают до закрытия месяца. Пустые пункты в ответе есть — экран их скрывает. */
export async function closeChecklist(db: PrismaClient, tenant: Tenant, month: string): Promise<CheckItem[]> {
  const { from, to } = monthBounds(month);
  const next = new Date(day(to).getTime() + 86_400_000);
  const inMonth = { gte: day(from), lte: day(to) };
  const [shifts, bank, drafts, assets, crypto, payroll] = await Promise.all([
    db.cashShift.count({ where: { tenantId: tenant.id, status: "OPEN", openedAt: { lt: next } } }),
    db.bankLine.count({ where: { tenantId: tenant.id, status: "OPEN", bookingDate: inMonth } }),
    db.invoice.count({ where: { tenantId: tenant.id, status: "DRAFT", date: inMonth } }),
    listAssets(db, tenant.id),
    tenant.baseCurrency ? readCryptoBook(db, tenant, to) : Promise.resolve(null),
    db.payrollRun.count({ where: { tenantId: tenant.id, month, status: "DRAFT" } }),
  ]);
  const dp = tenant.baseCurrency ? fiatDecimals(tenant.baseCurrency) : 2;
  const dep = previewMonth(assets, month, dp);
  const coins = (crypto?.coins ?? []).filter((c) => !c.toPost.isZero());
  const items: CheckItem[] = [
    { key: "open_shifts", count: shifts, amount: null },
    { key: "bank_open", count: bank, amount: null },
    { key: "draft_invoices", count: drafts, amount: null },
    { key: "depreciation_due", count: dep.length, amount: dep.length ? sum(dep.map((x) => x.due)).toString() : null },
    { key: "crypto_due", count: coins.length, amount: coins.length ? sum(coins.map((c) => c.toPost)).toString() : null },
    { key: "payroll_draft", count: payroll, amount: null },
  ];
  return CHECK_KEYS.map((k) => items.find((i) => i.key === k)!);
}

export async function closePeriod(
  db: PrismaClient, tenant: Tenant, actor: Actor,
  b: { month: string; force?: boolean; byName?: string },
): Promise<{ ok: true; openItems: CheckItem[] } | (CloseFail & { openItems?: CheckItem[] })> {
  const month = b.month;
  if (!MONTH_RE.test(month)) return fail(400, "month_invalid");
  if (month >= thisMonth()) return fail(409, "month_not_over");
  const t = tenant.id;
  const p = await db.period.findUnique({ where: { tenantId_month: { tenantId: t, month } } });
  if (p?.closedAt) return fail(409, "already_closed");
  const open = openItemsOf(await closeChecklist(db, tenant, month));
  if (open.length && !b.force) return { ...fail(409, "checklist_open"), openItems: open };
  const by = b.byName?.trim().slice(0, 120) || null;
  // Правила страны на день закрытия (слайс LD): отчёты закрытого месяца читают их, а не нынешние.
  const snap = await takeRulesSnapshot(db, tenant);
  const data = {
    closedAt: new Date(), closedBy: actor.id, closedByName: by,
    openItems: open.length ? (open as unknown as Prisma.InputJsonValue) : undefined,
    rulesSnapshot: snap as unknown as Prisma.InputJsonValue,
  };
  // Два нажатия разом: закрывает одно, второе видит уже закрытый месяц.
  const done = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${t} FOR UPDATE`;
    const cur = await tx.period.findUnique({ where: { tenantId_month: { tenantId: t, month } } });
    if (cur?.closedAt) return false;
    await tx.period.upsert({
      where: { tenantId_month: { tenantId: t, month } },
      create: { tenantId: t, month, ...data },
      update: { ...data, openItems: (open.length ? open : []) as unknown as Prisma.InputJsonValue },
    });
    return true;
  });
  if (!done) return fail(409, "already_closed");
  await audit(db, actor, "PERIOD_CLOSED", t, { month, name: by, forced: open.length > 0, openItems: open });
  return { ok: true, openItems: open };
}

export async function reopenPeriod(db: PrismaClient, tenant: Tenant, actor: Actor, b: { month: string; reason: string; byName?: string }): Promise<{ ok: true } | CloseFail> {
  if (!MONTH_RE.test(b.month)) return fail(400, "month_invalid");
  const reason = b.reason.trim();
  if (reason.length < 3) return fail(400, "reason_required");
  if (reason.length > 500) return fail(400, "reason_too_long");
  const t = tenant.id;
  const r = await db.period.updateMany({
    where: { tenantId: t, month: b.month, closedAt: { not: null } },
    data: { closedAt: null, reopenedAt: new Date(), reopenReason: reason, rulesSnapshot: Prisma.DbNull },
  });
  if (r.count === 0) return fail(409, "not_closed");
  await audit(db, actor, "PERIOD_REOPENED", t, { month: b.month, reason, name: b.byName?.trim().slice(0, 120) || null });
  return { ok: true };
}

/** Месяцы, которые можно закрыть: от первой проводки (или заведения) до прошлого месяца. */
export async function periodList(db: PrismaClient, tenant: Tenant) {
  const [first, rows] = await Promise.all([
    db.entry.findFirst({ where: { tenantId: tenant.id }, orderBy: { date: "asc" }, select: { date: true } }),
    db.period.findMany({ where: { tenantId: tenant.id } }),
  ]);
  return { first: (first?.date ?? tenant.createdAt).toISOString().slice(0, 7), rows: new Map(rows.map((r) => [r.month, r])) };
}

// ── Движение денег ─────────────────────────────────────────────────────────

export type FlowLineView = { code: string; name: string; amount: Dec };
export type FlowReport = {
  opening: Dec; closing: Dec; net: Dec; internal: number;
  sections: { section: FlowSection; lines: FlowLineView[]; inflow: Dec; outflow: Dec; total: Dec }[];
};

/**
 * Движение денег за период прямым методом. Деньги — счета плана у денежных счетов (касса,
 * банк, эквайринг, кошельки, биржи) плюс «деньги в пути»; монета — по оценке проводки, то
 * есть по себестоимости, а не по рынку. Чисел второй раз не считаем: всё из строк журнала.
 */
export async function cashFlow(db: PrismaClient, tenantId: string, from: string, to: string): Promise<FlowReport> {
  const [money, transit] = await Promise.all([
    db.moneyAccount.findMany({ where: { tenantId }, select: { accountId: true } }),
    db.account.findUnique({ where: { tenantId_systemKey: { tenantId, systemKey: "transit" } }, select: { id: true } }),
  ]);
  const ids = new Set(money.map((m) => m.accountId));
  if (transit) ids.add(transit.id);
  const isMoney = (id: string) => ids.has(id);
  const sel = { accountId: true, side: true, baseAmount: true } as const;
  const [before, upto, touched] = await Promise.all([
    db.line.findMany({ where: { tenantId, accountId: { in: [...ids] }, date: { lt: day(from) } }, select: sel }),
    db.line.findMany({ where: { tenantId, accountId: { in: [...ids] }, date: { lte: day(to) } }, select: sel }),
    db.line.findMany({ where: { tenantId, accountId: { in: [...ids] }, date: { gte: day(from), lte: day(to) } }, select: { entryId: true }, distinct: ["entryId"] }),
  ]);
  const entries = touched.length
    ? await db.entry.findMany({ where: { id: { in: touched.map((x) => x.entryId) } }, select: { lines: { select: sel } } })
    : [];
  const { byAccount, internal } = cashFlowByAccount(entries, isMoney);
  const accounts = byAccount.size
    ? await db.account.findMany({ where: { id: { in: [...byAccount.keys()] } }, select: { id: true, code: true, name: true, systemKey: true } })
    : [];
  const sections = FLOW_SECTIONS.map((section) => {
    const lines = accounts
      .filter((a) => flowSectionOf(a.systemKey) === section)
      .map((a) => ({ code: a.code, name: a.name, amount: byAccount.get(a.id)! }))
      .filter((l) => !l.amount.isZero())
      .sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true }));
    const inflow = sum(lines.filter((l) => l.amount.gt(0)).map((l) => l.amount));
    const outflow = sum(lines.filter((l) => l.amount.lt(0)).map((l) => l.amount)).neg();
    return { section, lines, inflow, outflow, total: inflow.minus(outflow) };
  }).filter((s) => s.lines.length > 0);
  const opening = moneyTotal(before);
  const closing = moneyTotal(upto);
  return { opening, closing, net: closing.minus(opening), internal, sections };
}

export const flowJson = (r: FlowReport) => ({
  opening: r.opening.toString(), closing: r.closing.toString(), net: r.net.toString(), internal_entries: r.internal,
  sections: r.sections.map((s) => ({
    section: s.section, inflow: s.inflow.toString(), outflow: s.outflow.toString(), total: s.total.toString(),
    lines: s.lines.map((l) => ({ code: l.code, name: l.name, amount: l.amount.toString() })),
  })),
});

export { Dec };
