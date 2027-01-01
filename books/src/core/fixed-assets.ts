import type { FixedAsset, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import {
  LIFE_MAX, NAME_MAX, cumulativeDue, disposeLines, dueFor, firstMonth, lastMonth, monthEnd, monthIndex,
  monthlyAmount, parseMonth, type Schedule,
} from "./asset-rules.js";
import { parseCashAmount } from "./cash-rules.js";
import { parseDate } from "./journal.js";
import { Dec, sum } from "./money.js";
import { PostError, dateGuard, periodClosed, postEntry, type EntryInput, type PostFail } from "./post.js";
import { accountBalance, applyChart } from "./routes.js";
import { fiatDecimals } from "./units.js";

// Основные средства и амортизация (шаг 7, слайс KN). Своей арифметики денег реестр не
// держит: стоимость, начисления и выбытие — проводки журнала одной дверью `postEntry`.
// В базе лежит то, чего в журнале нет: срок, ликвидационная стоимость, дата ввода и какие
// месяцы уже начислены (строка на средство и месяц — повтор не дублирует).

type Tx = Prisma.TransactionClient;
export type AssetFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string): AssetFail => ({ ok: false, status, code });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

/** Счета, на которые поступление стоимости не кредитуют: это сами счета средства. */
const CREDIT_FORBIDDEN = new Set(["fixed_assets", "depreciation_acc"]);

const MEMO = {
  acquire: { en: "Fixed asset No. {n} «{name}» put on the books", ru: "Основное средство № {n} «{name}» принято к учёту" },
  depreciate: { en: "Depreciation of No. {n} «{name}» for {m}", ru: "Амортизация № {n} «{name}» за {m}" },
  dispose: { en: "Fixed asset No. {n} «{name}» disposed", ru: "Выбытие основного средства № {n} «{name}»" },
} as const;
export function assetMemo(kind: keyof typeof MEMO, locale: string, v: { n: number; name: string; m?: string }) {
  const tpl = MEMO[kind][locale === "ru" ? "ru" : "en"];
  return tpl.replace("{n}", String(v.n)).replace("{name}", v.name.slice(0, 80)).replace("{m}", v.m ?? "");
}

export function scheduleOf(a: Pick<FixedAsset, "cost" | "salvage" | "lifeMonths" | "inServiceOn">): Schedule {
  return { cost: a.cost, salvage: a.salvage, lifeMonths: a.lifeMonths, inServiceOn: iso(a.inServiceOn) };
}

type AssetWithDep = FixedAsset & { depreciations: { month: string; amount: Dec; entryId: string; at: Date }[] };

/** Сколько начислено всего: до учёта, помесячно и досчитанное при выбытии. */
export function accumulatedOf(a: AssetWithDep): Dec {
  return a.priorDepreciation.plus(sum(a.depreciations.map((d) => d.amount))).plus(a.disposalDepreciation ?? 0);
}

export function assetView(a: AssetWithDep, dp: number) {
  const acc = accumulatedOf(a);
  const sch = scheduleOf(a);
  return {
    id: a.id, number: a.number, name: a.name, inventory_no: a.inventoryNo, status: a.status,
    acquired_on: iso(a.acquiredOn), in_service_on: iso(a.inServiceOn),
    cost: a.cost.toString(), salvage: a.salvage.toString(), life_months: a.lifeMonths,
    prior_depreciation: a.priorDepreciation.toString(),
    first_month: firstMonth(sch), last_month: lastMonth(sch), monthly: monthlyAmount(sch, dp).toString(),
    accumulated: acc.toString(), net: a.cost.minus(acc).toString(),
    last_depreciated: a.depreciations.length ? a.depreciations.map((d) => d.month).sort().at(-1)! : null,
    acquisition_entry: a.acquisitionEntryId,
    disposed_on: a.disposedOn ? iso(a.disposedOn) : null, disposal_entry: a.disposalEntryId, disposal_note: a.disposalNote,
    depreciations: a.depreciations.map((d) => ({ month: d.month, amount: d.amount.toString(), entry: d.entryId })),
  };
}

const WITH_DEP = { depreciations: { orderBy: { month: "asc" } } } satisfies Prisma.FixedAssetInclude;

export async function listAssets(db: PrismaClient, tenantId: string) {
  return db.fixedAsset.findMany({ where: { tenantId }, orderBy: { number: "asc" }, include: WITH_DEP });
}

export async function readAsset(db: PrismaClient, tenantId: string, id: string) {
  return db.fixedAsset.findFirst({ where: { id, tenantId }, include: WITH_DEP });
}

/**
 * Сверка реестра с книгой: остаток счёта «Основные средства» против стоимости живых средств
 * и остаток накопленной амортизации против начисленного по ним. Расхождение — не ошибка
 * ядра, а подсказка: стоимость пришла счётом поставщика, а средство не заведено, или наоборот.
 */
export async function assetBookCheck(db: PrismaClient, tenantId: string) {
  const [accs, rows] = await Promise.all([
    db.account.findMany({ where: { tenantId, systemKey: { in: ["fixed_assets", "depreciation_acc"] } }, select: { id: true, systemKey: true } }),
    listAssets(db, tenantId),
  ]);
  const live = rows.filter((a) => a.status === "ACTIVE");
  const book = async (key: string) => {
    const a = accs.find((x) => x.systemKey === key);
    return a ? accountBalance(db, a.id) : new Dec(0);
  };
  const costBook = await book("fixed_assets");
  const accBook = (await book("depreciation_acc")).neg();
  const costReg = sum(live.map((a) => a.cost));
  const accReg = sum(live.map(accumulatedOf));
  return { costBook, costRegister: costReg, accBook, accRegister: accReg, costDiff: costBook.minus(costReg), accDiff: accBook.minus(accReg) };
}

export type AssetInput = {
  name: string; inventoryNo?: string; acquiredOn: unknown; inServiceOn?: unknown;
  cost: unknown; salvage?: unknown; lifeMonths: unknown; priorDepreciation?: unknown;
  creditAccount?: string;
  /** Дата проводки поступления (перенос старого средства — дата вводных остатков). По умолчанию — дата приобретения. */
  bookedOn?: unknown;
  byName?: string;
};

/** Принять средство к учёту. С `creditAccount` — проводкой поступления, без — стоимость уже в книге. */
export async function createAsset(db: PrismaClient, tenant: Tenant, actor: Actor, b: AssetInput) {
  const base = tenant.baseCurrency;
  if (!base) return no(409, "base_currency_required");
  const dp = fiatDecimals(base);
  const name = (b.name ?? "").trim();
  if (!name || name.length > NAME_MAX) return no(400, "name_required");
  const inv = (b.inventoryNo ?? "").trim();
  if (inv.length > 40) return no(400, "inventory_no_too_long");
  const acquiredOn = parseDate(b.acquiredOn);
  if (!acquiredOn) return no(400, "acquired_on_invalid");
  const inServiceOn = b.inServiceOn === undefined || b.inServiceOn === "" ? acquiredOn : parseDate(b.inServiceOn);
  if (!inServiceOn) return no(400, "in_service_on_invalid");
  if (dateGuard(acquiredOn) || dateGuard(inServiceOn)) return no(400, "date_future");
  if (inServiceOn < acquiredOn) return no(400, "in_service_before_acquired");
  const cost = parseCashAmount(b.cost, dp);
  if (!cost) return no(400, "cost_invalid");
  const salvage = b.salvage === undefined || b.salvage === "" ? new Dec(0) : parseCashAmount(b.salvage, dp, true);
  if (!salvage || salvage.gte(cost)) return no(400, "salvage_invalid");
  const life = typeof b.lifeMonths === "number" ? b.lifeMonths : Number(String(b.lifeMonths ?? "").trim());
  if (!Number.isInteger(life) || life < 1 || life > LIFE_MAX) return no(400, "life_invalid");
  const prior = b.priorDepreciation === undefined || b.priorDepreciation === "" ? new Dec(0) : parseCashAmount(b.priorDepreciation, dp, true);
  if (!prior || prior.gt(cost.minus(salvage))) return no(400, "prior_invalid");
  const creditCode = (b.creditAccount ?? "").trim();
  const bookedOn = b.bookedOn === undefined || b.bookedOn === "" ? acquiredOn : parseDate(b.bookedOn);
  if (!bookedOn) return no(400, "booked_on_invalid");
  if (dateGuard(bookedOn)) return no(400, "date_future");
  if (bookedOn < acquiredOn) return no(400, "booked_before_acquired");
  if (prior.gt(0) && !creditCode) return no(400, "prior_needs_credit");
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  if (creditCode) {
    const acc = await db.account.findUnique({ where: { tenantId_code: { tenantId: tenant.id, code: creditCode } } });
    if (!acc || !acc.postable || acc.archivedAt || (acc.systemKey && CREDIT_FORBIDDEN.has(acc.systemKey))) return no(400, "credit_account_invalid");
    if (acc.unit && acc.unit !== base) return no(400, "credit_account_invalid");
  }
  try {
    const row = await db.$transaction(async (tx) => {
      const { assetSeq } = await tx.tenant.update({ where: { id: tenant.id }, data: { assetSeq: { increment: 1 } }, select: { assetSeq: true } });
      const a = await tx.fixedAsset.create({
        data: {
          tenantId: tenant.id, number: assetSeq, name, inventoryNo: inv || null,
          acquiredOn: new Date(acquiredOn), inServiceOn: new Date(inServiceOn),
          cost, salvage, lifeMonths: life, priorDepreciation: prior, createdByName: b.byName ?? null,
        },
      });
      let entryId: string | null = null;
      if (creditCode) {
        const memo = assetMemo("acquire", tenant.locale, { n: assetSeq, name });
        const lines: EntryInput["lines"] = [{ accountKey: "fixed_assets", side: "D", amount: cost.toString(), memo }] as EntryInput["lines"];
        if (prior.gt(0)) lines.push({ accountKey: "depreciation_acc", side: "C", amount: prior.toString(), memo } as EntryInput["lines"][number]);
        lines.push({ account: creditCode, side: "C", amount: cost.minus(prior).toString(), memo } as EntryInput["lines"][number]);
        const r = await postEntry(db, tenant, actor, {
          date: bookedOn, memo, externalId: `asset:${a.id}:acquire`, docRef: { kind: "FIXED_ASSET", id: a.id }, lines,
        } as EntryInput, tx);
        if (r.ok) entryId = r.entry.id;
      }
      await audit(tx, actor, "FIXED_ASSET_CREATED", tenant.id, { name: b.byName, asset: a.id, number: assetSeq, asset_name: name, cost: cost.toString(), life });
      return tx.fixedAsset.update({ where: { id: a.id }, data: { acquisitionEntryId: entryId }, include: WITH_DEP });
    });
    return { ok: true as const, asset: row };
  } catch (e) {
    return fromPost(e);
  }
}

function fromPost(e: unknown): AssetFail {
  if (e instanceof PostError) { const f: PostFail = e.fail; return { ok: false, status: f.status, code: f.code, line: f.line, detail: f.detail }; }
  if (e && typeof e === "object" && "asset" in e) return (e as { asset: AssetFail }).asset;
  throw e;
}
const abort = (status: number, code: string) => Object.assign(new Error(code), { asset: no(status, code) });

async function lockAsset(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "FixedAsset" WHERE id = ${id} FOR UPDATE`;
  return tx.fixedAsset.findUniqueOrThrow({ where: { id }, include: WITH_DEP });
}

/** Дата проводки за месяц: последний день месяца, но не позже сегодняшнего. */
export function depreciationDate(month: string, now = today()): string {
  const end = monthEnd(month);
  return end < now ? end : now;
}

export type RunResult = { ok: true; month: string; posted: number; total: string; skipped: { asset: number; code: string }[] };

/**
 * Начислить амортизацию за месяц по всем живым средствам. Пропущенные месяцы досчитываются
 * этим же начислением (нарастающий итог), повтор того же месяца ничего не добавит.
 */
export async function runDepreciation(db: PrismaClient, tenant: Tenant, actor: Actor, b: { month: unknown; byName?: string }): Promise<RunResult | AssetFail> {
  const month = parseMonth(b.month);
  if (!month) return no(400, "month_invalid");
  if (monthIndex(month) > monthIndex(today().slice(0, 7))) return no(400, "month_future");
  const base = tenant.baseCurrency;
  if (!base) return no(409, "base_currency_required");
  const dp = fiatDecimals(base);
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  const ids = (await db.fixedAsset.findMany({ where: { tenantId: tenant.id, status: "ACTIVE" }, select: { id: true }, orderBy: { number: "asc" } })).map((x) => x.id);
  const date = depreciationDate(month);
  let posted = 0; let total = new Dec(0);
  const skipped: RunResult["skipped"] = [];
  for (const id of ids) {
    try {
      const r = await db.$transaction(async (tx) => {
        const a = await lockAsset(tx, id);
        if (a.status !== "ACTIVE") return null;
        if (a.depreciations.some((d) => d.month === month)) return null;
        const due = dueFor(scheduleOf(a), month, accumulatedOf(a), dp);
        if (due.isZero()) return null;
        const memo = assetMemo("depreciate", tenant.locale, { n: a.number, name: a.name, m: month });
        const p = await postEntry(db, tenant, actor, {
          date, memo, externalId: `asset:${a.id}:dep:${month}`, docRef: { kind: "FIXED_ASSET", id: a.id },
          lines: [
            { accountKey: "depreciation_exp", side: "D", amount: due.toString(), memo },
            { accountKey: "depreciation_acc", side: "C", amount: due.toString(), memo },
          ],
        } as EntryInput, tx);
        if (!p.ok) throw abort(p.status, p.code);
        await tx.assetDepreciation.create({ data: { assetId: a.id, tenantId: tenant.id, month, amount: due, entryId: p.entry.id } });
        return { n: a.number, due };
      });
      if (r) { posted++; total = total.plus(r.due); }
    } catch (e) {
      const f = fromPost(e);
      const n = (await db.fixedAsset.findUnique({ where: { id }, select: { number: true } }))?.number ?? 0;
      skipped.push({ asset: n, code: f.code });
    }
  }
  await audit(db, actor, "DEPRECIATION_RUN", tenant.id, { name: b.byName, month, posted, total: total.toString(), skipped: skipped.length });
  return { ok: true, month, posted, total: total.toString(), skipped };
}

/** Выбытие: досчитать амортизацию до месяца выбытия и списать средство одной проводкой. */
export async function disposeAsset(db: PrismaClient, tenant: Tenant, actor: Actor, b: { id: string; date: unknown; note?: string; byName?: string }) {
  const base = tenant.baseCurrency;
  if (!base) return no(409, "base_currency_required");
  const dp = fiatDecimals(base);
  const date = parseDate(b.date);
  if (!date) return no(400, "date_invalid");
  if (dateGuard(date)) return no(400, "date_future");
  const a0 = await readAsset(db, tenant.id, b.id);
  if (!a0) return no(404, "not_found");
  if (a0.status !== "ACTIVE") return no(409, "already_disposed");
  if (date < iso(a0.acquiredOn)) return no(400, "date_before_acquired");
  const month = date.slice(0, 7);
  if (a0.depreciations.some((d) => monthIndex(d.month) > monthIndex(month))) return no(409, "depreciated_after");
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  try {
    const row = await db.$transaction(async (tx) => {
      const a = await lockAsset(tx, a0.id);
      if (a.status !== "ACTIVE") throw abort(409, "already_disposed");
      const before = accumulatedOf(a);
      const catchUp = dueFor(scheduleOf(a), month, before, dp);
      const memo = assetMemo("dispose", tenant.locale, { n: a.number, name: a.name });
      const p = await postEntry(db, tenant, actor, {
        date, memo, externalId: `asset:${a.id}:dispose`, docRef: { kind: "FIXED_ASSET", id: a.id },
        lines: disposeLines(a.cost, before, catchUp, memo),
      } as EntryInput, tx);
      if (!p.ok) throw abort(p.status, p.code);
      await audit(tx, actor, "FIXED_ASSET_DISPOSED", tenant.id, {
        name: b.byName, asset: a.id, number: a.number, date, net: a.cost.minus(before.plus(catchUp)).toString(),
      });
      return tx.fixedAsset.update({
        where: { id: a.id },
        data: { status: "DISPOSED", disposedOn: new Date(date), disposalEntryId: p.entry.id, disposalDepreciation: catchUp, disposalNote: note },
        include: WITH_DEP,
      });
    });
    return { ok: true as const, asset: row };
  } catch (e) {
    return fromPost(e);
  }
}

/** Что будет начислено за месяц, ничего не записывая — для предпросмотра на экране. */
export function previewMonth(rows: AssetWithDep[], month: string, dp: number) {
  return rows.filter((a) => a.status === "ACTIVE" && !a.depreciations.some((d) => d.month === month))
    .map((a) => ({ a, due: dueFor(scheduleOf(a), month, accumulatedOf(a), dp) }))
    .filter((x) => x.due.gt(0));
}

export { cumulativeDue };

/**
 * Амортизация по расписанию (слайс KY). У организаций с `autoDepreciation` раз в час
 * проверяем прошлый месяц: есть что начислить — начисляем той же `runDepreciation`, что
 * кнопка, от имени системы. Закрытый месяц не трогаем: один раз на месяц пишем в журнал
 * действий, что пропустили, и дальше молчим — иначе журнал заполнился бы каждым часом.
 */
export async function runAutoDepreciationSweep(db: PrismaClient, now = new Date()) {
  const month = prevMonthOf(now.toISOString().slice(0, 7));
  const tenants = await db.tenant.findMany({ where: { status: "ACTIVE", autoDepreciation: true, baseCurrency: { not: null } } });
  const out = { month, checked: tenants.length, posted: 0, skippedClosed: 0, failed: 0 };
  for (const tenant of tenants) {
    const dp = fiatDecimals(tenant.baseCurrency!);
    const rows = (await listAssets(db, tenant.id)).filter((a) => a.status === "ACTIVE");
    if (!previewMonth(rows, month, dp).length) continue;
    const actor = { kind: "SYSTEM" as const, id: null };
    if (await periodClosed(db, tenant.id, `${month}-01`)) {
      const said = await db.auditEvent.findFirst({ where: { tenantId: tenant.id, action: "AUTO_DEPRECIATION_SKIPPED", meta: { path: ["month"], equals: month } } });
      if (!said) await audit(db, actor, "AUTO_DEPRECIATION_SKIPPED", tenant.id, { month, reason: "period_closed" });
      out.skippedClosed++;
      continue;
    }
    const r = await runDepreciation(db, tenant, actor, { month, byName: "schedule" });
    if (!r.ok) { out.failed++; continue; }
    out.posted += r.posted;
    await audit(db, actor, "AUTO_DEPRECIATION_RUN", tenant.id, { month, posted: r.posted, total: r.total, skipped: r.skipped.length });
  }
  return out;
}

function prevMonthOf(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

export async function setAutoDepreciation(db: PrismaClient, tenant: Tenant, actor: Actor, on: boolean, byName?: string) {
  await db.tenant.update({ where: { id: tenant.id }, data: { autoDepreciation: on } });
  await audit(db, actor, "AUTO_DEPRECIATION_SET", tenant.id, { on, name: byName });
}
