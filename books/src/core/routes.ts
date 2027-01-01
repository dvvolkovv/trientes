import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Account, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { z } from "zod";
import { audit, type Actor } from "../audit.js";
import {
  accountBody, assetBody, counterpartyBody, dimensionBody, entryBody, itemBody, moneyBody,
  dimPatchBody, patchBody, ratesBody, reverseBody,
} from "./bodies.js";
import { MONEY_PARENT, UNIVERSAL_CHART, chartName } from "./chart.js";
import { parseDate, reverseSide, type DimRef } from "./journal.js";
import { Dec, parseAmount } from "./money.js";
import { assetCodeFree, resolveUnit } from "./units.js";
import { CLASS8, HS6, TCC, normGtin, normTrientesId } from "./wpp.js";
import { cashFlow, closeChecklist, closePeriod, flowJson, reopenPeriod } from "./close.js";
import { readVatReport, vatFiling, vatJson } from "./vat.js";
import { readVatReturn, vatReturnJson } from "./vat-return.js";
import { parseVatPeriod, periodOf, prevPeriod } from "./vat-rules.js";
import { MONTH_RE, openItemsOf } from "./close-rules.js";
import { DIM_PARENT, createDimension, reportDimension, updateDimension } from "./dimensions.js";
import { ENTRY_INCLUDE, dateGuard, entryView, periodClosed, postEntry, reverseEntry } from "./post.js";

type TCtx = { tenant: Tenant; actor: Actor };
export type CoreDeps = {
  db: PrismaClient;
  tenantCtx: (req: FastifyRequest, reply: FastifyReply) => Promise<TCtx | null>;
  parse: <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown, reply: FastifyReply) => T | null;
  fail: (reply: FastifyReply, status: number, code: string, extra?: Record<string, unknown>) => unknown;
};

type Tx = Prisma.TransactionClient;

const reasonOnly = z.object({ reason: z.string().trim().min(3, "reason_required").max(500) });
const closeBody = z.object({ force: z.boolean().optional(), by: z.string().trim().max(120).optional() });

export { RATE_MAX_AGE_DAYS } from "./post.js";


export type MoneyInput = {
  kind: "CASH" | "BANK" | "ACQUIRING" | "CRYPTO_WALLET" | "EXCHANGE";
  name: string; unit: string; dimension?: string;
  iban?: string; bankName?: string; network?: string; address?: string; provider?: string;
  /** Имя человека панели для журнала действий. */
  byName?: string;
};

/** Денежный счёт со своим счётом плана под группой своего вида. Одна дверь: API и касса. */
export async function createMoneyAccount(tx: Tx, t: string, locale: string, actor: Actor, b: MoneyInput) {
  await applyChart(tx, t, locale);
  const parent = await tx.account.findUnique({ where: { tenantId_systemKey: { tenantId: t, systemKey: MONEY_PARENT[b.kind] } } });
  if (!parent) throw Object.assign(new Error("money_parent_missing"), { statusCode: 409 });
  const n = await tx.account.count({ where: { parentId: parent.id, systemKey: null } });
  let code = "";
  for (let i = n + 1; i < n + 100; i++) {
    code = `${parent.code}.${String(i).padStart(2, "0")}`;
    if (!(await tx.account.findUnique({ where: { tenantId_code: { tenantId: t, code } } }))) break;
  }
  const acc = await tx.account.create({
    data: { tenantId: t, code, name: b.name, type: "ASSET", parentId: parent.id, postable: true, unit: b.unit },
  });
  const row = await tx.moneyAccount.create({
    data: {
      tenantId: t, kind: b.kind, name: b.name, unit: b.unit, accountId: acc.id, dimensionId: b.dimension ?? null,
      iban: b.iban, bankName: b.bankName, network: b.network, address: b.address, provider: b.provider,
    },
  });
  await audit(tx, actor, "MONEY_ACCOUNT_CREATED", t, { ...(b.byName ? { name: b.byName } : {}), id: row.id, kind: b.kind, unit: b.unit, account: code });
  return { row, code };
}

/** Шаблон плана счетов: заводит недостающее по ключу, своё не трогает. */
export async function applyChart(tx: Tx, tenantId: string, locale: string): Promise<number> {
  const have = await tx.account.findMany({ where: { tenantId }, select: { id: true, code: true, systemKey: true } });
  const byKey = new Map(have.filter((a) => a.systemKey).map((a) => [a.systemKey!, a.id]));
  const codes = new Set(have.map((a) => a.code));
  const byCode = new Map(have.map((a) => [a.code, a.id]));
  let made = 0;
  for (const row of UNIVERSAL_CHART) {
    if (byKey.has(row.key)) continue;
    if (codes.has(row.code)) continue; // код занят своим счётом организации — не перетираем
    const parentId = row.parent ? byCode.get(row.parent) ?? null : null;
    const a = await tx.account.create({
      data: {
        tenantId, code: row.code, name: chartName(row, locale), type: row.type, parentId,
        postable: row.postable, systemKey: row.key,
      },
    });
    byKey.set(row.key, a.id); byCode.set(row.code, a.id); codes.add(row.code);
    made++;
  }
  return made;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

function accountView(a: Account & { parent?: { code: string } | null }) {
  return {
    id: a.id, code: a.code, name: a.name, type: a.type, parent: a.parent?.code ?? null,
    postable: a.postable, unit: a.unit, system_key: a.systemKey, archived: !!a.archivedAt,
  };
}

export function registerCore(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const assetsOf = async (tenantId: string) =>
    new Map((await db.cryptoAsset.findMany({ where: { tenantId } })).map((a) => [a.code, a]));

  const unitOk = async (tenantId: string, code: string) => resolveUnit(code, await assetsOf(tenantId));

  // ── Единицы ─────────────────────────────────────────────────────────────
  app.get("/v1/assets", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await db.cryptoAsset.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { code: "asc" } });
    return { ok: true, base_currency: ctx.tenant.baseCurrency, assets: rows.map((a) => ({
      code: a.code, name: a.name, network: a.network, contract: a.contract, decimals: a.decimals,
    })) };
  });

  app.post("/v1/assets", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(assetBody, req.body, reply); if (!b) return;
    if (!assetCodeFree(b.code)) return fail(reply, 400, "asset_code_is_fiat");
    try {
      const a = await db.cryptoAsset.create({ data: { tenantId: ctx.tenant.id, ...b } });
      await audit(db, ctx.actor, "ASSET_CREATED", ctx.tenant.id, { code: a.code, network: a.network });
      return reply.code(201).send({ ok: true, asset: { code: a.code, decimals: a.decimals } });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return fail(reply, 409, "asset_exists");
      throw e;
    }
  });

  // ── План счетов ─────────────────────────────────────────────────────────
  app.get("/v1/accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await db.account.findMany({
      where: { tenantId: ctx.tenant.id }, orderBy: { code: "asc" }, include: { parent: { select: { code: true } } },
    });
    return { ok: true, accounts: rows.map(accountView) };
  });

  app.post("/v1/accounts/template", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const made = await db.$transaction(async (tx) => {
      const n = await applyChart(tx, ctx.tenant.id, ctx.tenant.locale);
      if (n) await audit(tx, ctx.actor, "CHART_TEMPLATE_APPLIED", ctx.tenant.id, { created: n });
      return n;
    });
    return { ok: true, created: made };
  });

  app.post("/v1/accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(accountBody, req.body, reply); if (!b) return;
    const t = ctx.tenant.id;
    let parentId: string | null = null;
    let type = b.type;
    if (b.parent) {
      const p = await db.account.findUnique({ where: { tenantId_code: { tenantId: t, code: b.parent } } });
      if (!p) return fail(reply, 400, "parent_unknown");
      if (p.postable) return fail(reply, 400, "parent_postable");
      if (type && type !== p.type) return fail(reply, 400, "type_mismatch");
      type = p.type; parentId = p.id;
    }
    if (!type) return fail(reply, 400, "type_required");
    if (b.unit && !(await unitOk(t, b.unit))) return fail(reply, 400, "unit_unknown");
    try {
      const a = await db.account.create({
        data: { tenantId: t, code: b.code, name: b.name, type, parentId, postable: b.postable ?? true, unit: b.unit ?? null },
        include: { parent: { select: { code: true } } },
      });
      await audit(db, ctx.actor, "ACCOUNT_CREATED", t, { code: a.code });
      return reply.code(201).send({ ok: true, account: accountView(a) });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return fail(reply, 409, "code_taken");
      throw e;
    }
  });

  app.patch<{ Params: { code: string } }>("/v1/accounts/:code", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(patchBody, req.body, reply); if (!b) return;
    const a = await db.account.findUnique({ where: { tenantId_code: { tenantId: ctx.tenant.id, code: req.params.code } } });
    if (!a) return fail(reply, 404, "not_found");
    if (b.archived) {
      const bal = await accountBalance(db, a.id);
      if (!bal.isZero()) return fail(reply, 409, "balance_not_zero");
    }
    const u = await db.account.update({
      where: { id: a.id },
      data: { name: b.name, archivedAt: b.archived === undefined ? undefined : b.archived ? new Date() : null },
      include: { parent: { select: { code: true } } },
    });
    await audit(db, ctx.actor, "ACCOUNT_UPDATED", ctx.tenant.id, { code: a.code, ...b });
    return { ok: true, account: accountView(u) };
  });

  // ── Структура и аналитики ───────────────────────────────────────────────
  app.get<{ Querystring: { kind?: string } }>("/v1/dimensions", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const kind = req.query.kind && req.query.kind in DIM_PARENT ? (req.query.kind as DimRef["kind"]) : undefined;
    const rows = await db.dimension.findMany({ where: { tenantId: ctx.tenant.id, kind }, orderBy: [{ kind: "asc" }, { code: "asc" }] });
    return { ok: true, dimensions: rows.map((d) => ({
      id: d.id, kind: d.kind, code: d.code, name: d.name, parent: d.parentId, archived: !!d.archivedAt,
    })) };
  });

  app.post("/v1/dimensions", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(dimensionBody, req.body, reply); if (!b) return;
    const r = await createDimension(db, ctx.tenant.id, ctx.actor, b);
    if (!r.ok) return fail(reply, r.code === "code_taken" ? 409 : 400, r.code);
    const d = r.dimension;
    return reply.code(201).send({ ok: true, dimension: { id: d.id, kind: d.kind, code: d.code, name: d.name, parent: d.parentId } });
  });

  app.patch<{ Params: { id: string } }>("/v1/dimensions/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(dimPatchBody, req.body, reply); if (!b) return;
    const r = await updateDimension(db, ctx.tenant.id, ctx.actor, req.params.id, b);
    if (!r.ok) return fail(reply, r.code === "not_found" ? 404 : 400, r.code);
    return { ok: true };
  });

  // ── Денежные счета ──────────────────────────────────────────────────────
  app.get("/v1/money-accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await db.moneyAccount.findMany({
      where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "asc" }, include: { account: { select: { code: true } } },
    });
    const bal = await unitBalances(db, rows.map((r) => r.accountId));
    return { ok: true, money_accounts: rows.map((m) => ({
      id: m.id, kind: m.kind, name: m.name, unit: m.unit, account: m.account.code, dimension: m.dimensionId,
      iban: m.iban, bank_name: m.bankName, network: m.network, address: m.address, provider: m.provider,
      archived: !!m.archivedAt, balance: (bal.get(m.accountId) ?? new Dec(0)).toString(),
    })) };
  });

  app.post("/v1/money-accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(moneyBody, req.body, reply); if (!b) return;
    const t = ctx.tenant.id;
    const unit = await unitOk(t, b.unit);
    if (!unit) return fail(reply, 400, "unit_unknown");
    const crypto = b.kind === "CRYPTO_WALLET";
    if (crypto && unit.kind !== "CRYPTO") return fail(reply, 400, "wallet_needs_crypto");
    if (b.kind === "BANK" && unit.kind !== "FIAT") return fail(reply, 400, "bank_needs_fiat");
    if (b.dimension) {
      const d = await db.dimension.findFirst({ where: { id: b.dimension, tenantId: t } });
      if (!d) return fail(reply, 400, "dimension_unknown");
    }
    const m = await db.$transaction((tx) => createMoneyAccount(tx, t, ctx.tenant.locale, ctx.actor, { ...b, unit: unit.code, byName: undefined }));
    return reply.code(201).send({ ok: true, money_account: { id: m.row.id, account: m.code, unit: m.row.unit } });
  });

  app.patch<{ Params: { id: string } }>("/v1/money-accounts/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(patchBody, req.body, reply); if (!b) return;
    const m = await db.moneyAccount.findFirst({ where: { id: req.params.id, tenantId: ctx.tenant.id } });
    if (!m) return fail(reply, 404, "not_found");
    if (b.archived && !(await accountBalance(db, m.accountId)).isZero()) return fail(reply, 409, "balance_not_zero");
    const archivedAt = b.archived === undefined ? undefined : b.archived ? new Date() : null;
    await db.$transaction([
      db.moneyAccount.update({ where: { id: m.id }, data: { name: b.name, archivedAt } }),
      db.account.update({ where: { id: m.accountId }, data: { name: b.name, archivedAt } }),
    ]);
    return { ok: true };
  });

  // ── Курсы ───────────────────────────────────────────────────────────────
  app.put("/v1/rates", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(ratesBody, req.body, reply); if (!b) return;
    const base = ctx.tenant.baseCurrency;
    const assets = await assetsOf(ctx.tenant.id);
    const rows: { date: string; unit: string; quote: string; rate: Dec; source: string }[] = [];
    for (let i = 0; i < b.rates.length; i++) {
      const r = b.rates[i];
      const date = parseDate(r.date);
      const quote = r.quote ?? base;
      const rate = parseAmount(r.rate);
      if (!date) return fail(reply, 400, "date_invalid", { index: i });
      if (!quote) return fail(reply, 409, "base_currency_required");
      if (!resolveUnit(r.unit, assets) || !resolveUnit(quote, assets)) return fail(reply, 400, "unit_unknown", { index: i });
      if (r.unit === quote) return fail(reply, 400, "rate_same_unit", { index: i });
      if (!rate || rate.isZero()) return fail(reply, 400, "rate_invalid", { index: i });
      rows.push({ date, unit: r.unit, quote, rate, source: r.source });
    }
    await db.$transaction(rows.map((r) => db.rate.upsert({
      where: { tenantId_unit_quote_date: { tenantId: ctx.tenant.id, unit: r.unit, quote: r.quote, date: new Date(r.date) } },
      create: { tenantId: ctx.tenant.id, unit: r.unit, quote: r.quote, date: new Date(r.date), rate: r.rate, source: r.source },
      update: { rate: r.rate, source: r.source },
    })));
    return { ok: true, saved: rows.length };
  });

  app.get<{ Querystring: { unit?: string; date?: string } }>("/v1/rates", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const date = req.query.date ? parseDate(req.query.date) : null;
    const rows = await db.rate.findMany({
      where: { tenantId: ctx.tenant.id, unit: req.query.unit?.toUpperCase(), date: date ? { lte: new Date(date) } : undefined },
      orderBy: { date: "desc" }, take: 200,
    });
    return { ok: true, rates: rows.map((r) => ({ date: iso(r.date), unit: r.unit, quote: r.quote, rate: r.rate.toString(), source: r.source })) };
  });

  // ── Контрагенты и номенклатура ──────────────────────────────────────────
  for (const kind of ["counterparties", "items"] as const) {
    app.get<{ Querystring: { q?: string } }>(`/v1/${kind}`, async (req, reply) => {
      const ctx = await tenantCtx(req, reply); if (!ctx) return;
      const q = req.query.q?.trim();
      const where = { tenantId: ctx.tenant.id, ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}) };
      const rows = kind === "items"
        ? await db.item.findMany({ where, orderBy: { name: "asc" }, take: 500 })
        : await db.counterparty.findMany({ where, orderBy: { name: "asc" }, take: 500 });
      return { ok: true, [kind]: rows, truncated: rows.length === 500 };
    });
  }

  app.post("/v1/counterparties", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(counterpartyBody, req.body, reply); if (!b) return;
    try {
      const c = await db.counterparty.create({ data: { tenantId: ctx.tenant.id, ...b } });
      return reply.code(201).send({ ok: true, counterparty: c });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return fail(reply, 409, "external_id_taken");
      throw e;
    }
  });

  app.post("/v1/items", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(itemBody, req.body, reply); if (!b) return;
    const data: Prisma.ItemUncheckedCreateInput = { tenantId: ctx.tenant.id, name: b.name, uom: b.uom, originCountry: b.originCountry, externalId: b.externalId };
    if (b.trientesId) { const v = normTrientesId(b.trientesId); if (!v) return fail(reply, 400, "trientes_id_invalid"); data.trientesId = v; }
    if (b.gtin) { const v = normGtin(b.gtin); if (!v) return fail(reply, 400, "gtin_invalid"); data.gtin = v; }
    if (b.tcc) { const v = b.tcc.toUpperCase(); if (!TCC.test(v)) return fail(reply, 400, "tcc_invalid"); data.tcc = v; }
    for (const [k, re] of [["gpc", CLASS8], ["unspsc", CLASS8], ["hs", HS6]] as const) {
      const raw = b[k]?.replace(/[\s.]/g, "");
      if (raw) { if (!re.test(raw)) return fail(reply, 400, `${k}_invalid`); data[k] = raw; }
    }
    try {
      const i = await db.item.create({ data });
      return reply.code(201).send({ ok: true, item: i });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return fail(reply, 409, "item_exists");
      throw e;
    }
  });

  // ── Журнал проводок ─────────────────────────────────────────────────────
  app.post("/v1/entries", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(entryBody, req.body, reply); if (!b) return;
    const r = await postEntry(db, ctx.tenant, ctx.actor, b);
    if (!r.ok) return fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);
    return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, entry: entryView(r.entry) });
  });

  app.get<{ Querystring: { from?: string; to?: string; account?: string; limit?: string; before?: string } }>(
    "/v1/entries", async (req, reply) => {
      const ctx = await tenantCtx(req, reply); if (!ctx) return;
      const q = req.query;
      const from = q.from ? parseDate(q.from) : null;
      const to = q.to ? parseDate(q.to) : null;
      const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
      const before = q.before ? Number(q.before) : null;
      const where: Prisma.EntryWhereInput = {
        tenantId: ctx.tenant.id,
        date: from || to ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } : undefined,
        number: before ? { lt: before } : undefined,
        lines: q.account ? { some: { account: { code: q.account } } } : undefined,
      };
      const rows = await db.entry.findMany({ where, orderBy: { number: "desc" }, take: limit, include: ENTRY_INCLUDE });
      return { ok: true, entries: rows.map(entryView), next_before: rows.length === limit ? rows[rows.length - 1].number : null };
    });

  app.get<{ Params: { id: string } }>("/v1/entries/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const e = await db.entry.findFirst({ where: { id: req.params.id, tenantId: ctx.tenant.id }, include: ENTRY_INCLUDE });
    if (!e) return fail(reply, 404, "not_found");
    return { ok: true, entry: entryView(e) };
  });

  app.post<{ Params: { id: string } }>("/v1/entries/:id/reverse", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(reverseBody, req.body, reply); if (!b) return;
    const r = await reverseEntry(db, ctx.tenant, ctx.actor, req.params.id, b);
    if (!r.ok) return fail(reply, r.status, r.code);
    return reply.code(201).send({ ok: true, entry: entryView(r.entry) });
  });

  // ── Периоды ─────────────────────────────────────────────────────────────
  app.get("/v1/periods", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await db.period.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { month: "desc" } });
    return { ok: true, periods: rows.map((p) => ({
      month: p.month, closed: !!p.closedAt, closed_at: p.closedAt?.toISOString() ?? null,
      closed_by: p.closedByName, open_items: p.closedAt ? (p.openItems ?? []) : [],
      reopened_at: p.reopenedAt?.toISOString() ?? null, reopen_reason: p.reopenReason,
    })) };
  });

  app.get<{ Params: { month: string } }>("/v1/periods/:month/checklist", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    if (!MONTH_RE.test(req.params.month)) return fail(reply, 400, "month_invalid");
    const items = await closeChecklist(db, ctx.tenant, req.params.month);
    return { ok: true, month: req.params.month, items, open: openItemsOf(items).map((i) => i.key) };
  });

  app.post<{ Params: { month: string } }>("/v1/periods/:month/close", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(closeBody, req.body ?? {}, reply); if (!b) return;
    const r = await closePeriod(db, ctx.tenant, ctx.actor, { month: req.params.month, force: b.force, byName: b.by });
    if (!r.ok) return reply.code(r.status).send({ ok: false, code: r.code, ...(r.openItems ? { open_items: r.openItems } : {}) });
    return { ok: true, open_items: r.openItems };
  });

  // Закрытие года (KY). Модуль грузится по месту: он сам читает отсюда `trialBalance`.
  app.get("/v1/years", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const { yearList } = await import("./year-close.js");
    return { years: (await yearList(db, ctx.tenant.id)).map((y) => ({ year: y.year, closed: y.closed, result: y.result })) };
  });

  app.post<{ Params: { year: string } }>("/v1/years/:year/close", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const { closeYear } = await import("./year-close.js");
    const r = await closeYear(db, ctx.tenant, ctx.actor, { year: req.params.year });
    if (!r.ok) return fail(reply, r.status, r.code);
    return { ok: true, entry_id: r.entryId, result: r.result };
  });

  app.post<{ Params: { year: string } }>("/v1/years/:year/reopen", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(reasonOnly, req.body, reply); if (!b) return;
    const { reopenYear } = await import("./year-close.js");
    const r = await reopenYear(db, ctx.tenant, ctx.actor, { year: req.params.year, reason: b.reason });
    if (!r.ok) return fail(reply, r.status, r.code);
    return { ok: true };
  });

  app.post<{ Params: { month: string } }>("/v1/periods/:month/reopen", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(reasonOnly, req.body, reply); if (!b) return;
    const r = await reopenPeriod(db, ctx.tenant, ctx.actor, { month: req.params.month, reason: b.reason });
    if (!r.ok) return fail(reply, r.status, r.code);
    return { ok: true };
  });

  app.get<{ Querystring: { from?: string; to?: string } }>("/v1/reports/cash-flow", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const from = parseDate(req.query.from ?? "");
    const to = parseDate(req.query.to ?? "");
    if (!from || !to || from > to) return fail(reply, 400, "period_invalid");
    return { ok: true, base_currency: ctx.tenant.baseCurrency, from, to, ...flowJson(await cashFlow(db, ctx.tenant.id, from, to)) };
  });

  // ── Сводка НДС (слайс KS) ───────────────────────────────────────────────
  app.get<{ Querystring: { period?: string } }>("/v1/reports/vat", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    let p = req.query.period ? parseVatPeriod(req.query.period) : null;
    if (req.query.period && !p) return fail(reply, 400, "period_invalid");
    if (!p) p = prevPeriod(periodOf((await vatFiling(db, ctx.tenant)).kind, new Date().toISOString().slice(0, 10)));
    return { ok: true, base_currency: ctx.tenant.baseCurrency, ...vatJson(await readVatReport(db, ctx.tenant, p)) };
  });

  // ── Декларация НДС по форме страны (слайс LA) ───────────────────────────
  app.get<{ Querystring: { period?: string; locale?: string } }>("/v1/reports/vat-return", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    let p = req.query.period ? parseVatPeriod(req.query.period) : null;
    if (req.query.period && !p) return fail(reply, 400, "period_invalid");
    if (!p) p = prevPeriod(periodOf((await vatFiling(db, ctx.tenant)).kind, new Date().toISOString().slice(0, 10)));
    const locale = /^[a-z]{2}$/.test(req.query.locale ?? "") ? req.query.locale! : "en";
    const r = await readVatReturn(db, ctx.tenant, p, locale);
    if (!r.form) return fail(reply, 404, "return_form_missing");
    return { ok: true, base_currency: ctx.tenant.baseCurrency, ...vatReturnJson(r, locale) };
  });

  // ── Отчёт: оборотно-сальдовая ведомость ─────────────────────────────────
  app.get<{ Querystring: { from?: string; to?: string; dimension?: string; source?: string } }>(
    "/v1/reports/trial-balance", async (req, reply) => {
      const ctx = await tenantCtx(req, reply); if (!ctx) return;
      const from = parseDate(req.query.from ?? "");
      const to = parseDate(req.query.to ?? "");
      if (!from || !to || from > to) return fail(reply, 400, "period_invalid");
      const src = req.query.source;
      if (src !== undefined && !/^[a-z0-9]{1,20}$/.test(src)) return fail(reply, 400, "source_invalid");
      let dims: string[] | undefined;
      if (req.query.dimension) {
        const d = await reportDimension(db, ctx.tenant.id, req.query.dimension);
        if (!d) return fail(reply, 404, "dimension_unknown");
        dims = d.ids;
      }
      const report = await trialBalance(db, ctx.tenant.id, from, to, dims, src);
      return { ok: true, base_currency: ctx.tenant.baseCurrency, from, to, ...report };
    });
}


/** Сальдо счёта в его единице (дебет минус кредит). Счёт денег — в одной единице. */
export async function accountBalance(db: PrismaClient | Tx, accountId: string): Promise<Dec> {
  return (await unitBalances(db, [accountId])).get(accountId) ?? new Dec(0);
}

export async function unitBalances(db: PrismaClient | Tx, accountIds: string[]): Promise<Map<string, Dec>> {
  if (!accountIds.length) return new Map();
  const g = await db.line.groupBy({ by: ["accountId", "side"], where: { accountId: { in: accountIds } }, _sum: { amount: true } });
  const m = new Map<string, Dec>();
  for (const r of g) {
    const v = new Dec(r._sum.amount ?? 0);
    m.set(r.accountId, (m.get(r.accountId) ?? new Dec(0)).plus(r.side === "D" ? v : v.neg()));
  }
  return m;
}

type TBRow = {
  code: string; name: string; type: string; postable: boolean; parent: string | null; system_key: string | null;
  opening: string; debit: string; credit: string; closing: string;
};

/** Ведомость в валюте учёта: остаток на начало, обороты, остаток на конец; группы — суммой детей. */
/**
 * `source` — только проводки, пришедшие от источника с этим ключом (`hj` → `hj:…`). Сверка
 * платформы сравнивает то, что она прислала, а не кассовые смены и ручные проводки,
 * которые организация делает здесь сама (слайс KH).
 */
/**
 * `dimensions` — аналитика **с потомками** (`reportDimension`): отчёт филиала видит строки
 * его точек и касс, даже если точку отнесли к филиалу после проводки.
 */
/** `excludeClosing` — без проводок закрытия года (KY): их не считает отчёт о прибылях и убытках. */
export async function trialBalance(db: PrismaClient, tenantId: string, from: string, to: string, dimensions?: readonly string[], source?: string, opts: { excludeClosing?: boolean } = {}) {
  const entryWhere = {
    ...(source ? { externalId: { startsWith: `${source}:` } } : {}),
    ...(opts.excludeClosing ? { closingYear: null } : {}),
  };
  const dimWhere = {
    ...(dimensions ? { dimensions: { some: { dimensionId: { in: [...dimensions] } } } } : {}),
    ...(Object.keys(entryWhere).length ? { entry: entryWhere } : {}),
  };
  const [accounts, before, during] = await Promise.all([
    db.account.findMany({ where: { tenantId }, orderBy: { code: "asc" }, include: { parent: { select: { code: true } } } }),
    db.line.groupBy({ by: ["accountId", "side"], where: { tenantId, date: { lt: new Date(from) }, ...dimWhere }, _sum: { baseAmount: true } }),
    db.line.groupBy({ by: ["accountId", "side"], where: { tenantId, date: { gte: new Date(from), lte: new Date(to) }, ...dimWhere }, _sum: { baseAmount: true } }),
  ]);
  const zero = () => ({ opening: new Dec(0), debit: new Dec(0), credit: new Dec(0) });
  const acc = new Map(accounts.map((a) => [a.id, zero()]));
  for (const r of before) {
    const x = acc.get(r.accountId); if (!x) continue;
    const v = new Dec(r._sum.baseAmount ?? 0);
    x.opening = x.opening.plus(r.side === "D" ? v : v.neg());
  }
  for (const r of during) {
    const x = acc.get(r.accountId); if (!x) continue;
    const v = new Dec(r._sum.baseAmount ?? 0);
    if (r.side === "D") x.debit = x.debit.plus(v); else x.credit = x.credit.plus(v);
  }
  // Группы — суммой потомков снизу вверх.
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const depth = (id: string) => { let d = 0; let p = byId.get(id)?.parentId; while (p && d < 20) { d++; p = byId.get(p)?.parentId; } return d; };
  for (const a of [...accounts].sort((x, y) => depth(y.id) - depth(x.id))) {
    if (!a.parentId) continue;
    const c = acc.get(a.id)!; const p = acc.get(a.parentId); if (!p) continue;
    p.opening = p.opening.plus(c.opening); p.debit = p.debit.plus(c.debit); p.credit = p.credit.plus(c.credit);
  }
  const rows: TBRow[] = accounts.map((a) => {
    const x = acc.get(a.id)!;
    return {
      code: a.code, name: a.name, type: a.type, postable: a.postable, parent: a.parent?.code ?? null,
      system_key: a.systemKey,
      opening: x.opening.toString(), debit: x.debit.toString(), credit: x.credit.toString(),
      closing: x.opening.plus(x.debit).minus(x.credit).toString(),
    };
  });
  let td = new Dec(0), tc = new Dec(0);
  for (const a of accounts) if (a.postable) { const x = acc.get(a.id)!; td = td.plus(x.debit); tc = tc.plus(x.credit); }
  return { accounts: rows.filter((r) => r.postable ? r.opening !== "0" || r.debit !== "0" || r.credit !== "0" : true), totals: { debit: td.toString(), credit: tc.toString() } };
}

