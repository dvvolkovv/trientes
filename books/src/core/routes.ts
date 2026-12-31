import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Account, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { z } from "zod";
import { audit, type Actor } from "../audit.js";
import {
  accountBody, assetBody, counterpartyBody, dimensionBody, entryBody, itemBody, moneyBody,
  patchBody, ratesBody, reverseBody,
} from "./bodies.js";
import { MONEY_PARENT, UNIVERSAL_CHART, chartName } from "./chart.js";
import { buildLines, monthOf, parseDate, reverseSide, type BuildCtx, type DimRef } from "./journal.js";
import { Dec, parseAmount } from "./money.js";
import { assetCodeFree, fiatDecimals, resolveUnit } from "./units.js";
import { CLASS8, HS6, TCC, normGtin, normTrientesId } from "./wpp.js";

type TCtx = { tenant: Tenant; actor: Actor };
export type CoreDeps = {
  db: PrismaClient;
  tenantCtx: (req: FastifyRequest, reply: FastifyReply) => Promise<TCtx | null>;
  parse: <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown, reply: FastifyReply) => T | null;
  fail: (reply: FastifyReply, status: number, code: string, extra?: Record<string, unknown>) => unknown;
};

type Tx = Prisma.TransactionClient;

const reasonOnly = z.object({ reason: z.string().trim().min(3, "reason_required").max(500) });

/** Курс берётся не старше этого числа дней до даты проводки. */
export const RATE_MAX_AGE_DAYS = 10;

const DIM_PARENT: Record<string, readonly string[] | null> = {
  BRANCH: null,
  POINT: ["BRANCH"],
  CASH_DESK: ["POINT", "BRANCH"],
  WAREHOUSE: ["POINT", "BRANCH"],
  PROJECT: ["PROJECT"],
  COST_CENTER: ["COST_CENTER"],
};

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
const s = (d: Dec | null | undefined) => (d == null ? null : d.toString());

function accountView(a: Account & { parent?: { code: string } | null }) {
  return {
    id: a.id, code: a.code, name: a.name, type: a.type, parent: a.parent?.code ?? null,
    postable: a.postable, unit: a.unit, system_key: a.systemKey, archived: !!a.archivedAt,
  };
}

const ENTRY_INCLUDE = {
  lines: {
    orderBy: { n: "asc" },
    include: { account: { select: { code: true } }, dimensions: { select: { kind: true, dimensionId: true } } },
  },
  reversedBy: { select: { id: true } },
} satisfies Prisma.EntryInclude;
type EntryFull = Prisma.EntryGetPayload<{ include: typeof ENTRY_INCLUDE }>;

function entryView(e: EntryFull) {
  return {
    id: e.id, number: e.number, date: iso(e.date), memo: e.memo, external_id: e.externalId,
    doc_ref: e.docRef, reverses_id: e.reversesId, reversed_by: e.reversedBy?.id ?? null,
    created_at: e.createdAt.toISOString(),
    lines: e.lines.map((l) => ({
      n: l.n, account: l.account.code, side: l.side, amount: s(l.amount), unit: l.unit,
      base_amount: s(l.baseAmount), rate: s(l.rate), qty: s(l.qty), item: l.itemId,
      counterparty: l.counterpartyId, money_account: l.moneyAccountId, memo: l.memo,
      dimensions: l.dimensions.map((d) => ({ kind: d.kind, id: d.dimensionId })),
    })),
  };
}

function bodyHash(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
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
    const allowed = DIM_PARENT[b.kind];
    let parentId: string | null = null;
    if (b.parent) {
      const p = await db.dimension.findFirst({ where: { id: b.parent, tenantId: ctx.tenant.id } });
      if (!p) return fail(reply, 400, "parent_unknown");
      if (!allowed || !allowed.includes(p.kind)) return fail(reply, 400, "parent_kind_invalid");
      parentId = p.id;
    }
    try {
      const d = await db.dimension.create({ data: { tenantId: ctx.tenant.id, kind: b.kind, code: b.code, name: b.name, parentId } });
      await audit(db, ctx.actor, "DIMENSION_CREATED", ctx.tenant.id, { kind: d.kind, code: d.code });
      return reply.code(201).send({ ok: true, dimension: { id: d.id, kind: d.kind, code: d.code, name: d.name, parent: d.parentId } });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return fail(reply, 409, "code_taken");
      throw e;
    }
  });

  app.patch<{ Params: { id: string } }>("/v1/dimensions/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(patchBody, req.body, reply); if (!b) return;
    const d = await db.dimension.findFirst({ where: { id: req.params.id, tenantId: ctx.tenant.id } });
    if (!d) return fail(reply, 404, "not_found");
    await db.dimension.update({
      where: { id: d.id },
      data: { name: b.name, archivedAt: b.archived === undefined ? undefined : b.archived ? new Date() : null },
    });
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
    const m = await db.$transaction(async (tx) => {
      await applyChart(tx, t, ctx.tenant.locale);
      const parent = await tx.account.findUnique({ where: { tenantId_systemKey: { tenantId: t, systemKey: MONEY_PARENT[b.kind] } } });
      if (!parent) throw Object.assign(new Error("money_parent_missing"), { statusCode: 409 });
      const n = await tx.account.count({ where: { parentId: parent.id } });
      let code = "";
      for (let i = n + 1; i < n + 100; i++) {
        code = `${parent.code}.${String(i).padStart(2, "0")}`;
        if (!(await tx.account.findUnique({ where: { tenantId_code: { tenantId: t, code } } }))) break;
      }
      const acc = await tx.account.create({
        data: { tenantId: t, code, name: b.name, type: "ASSET", parentId: parent.id, postable: true, unit: unit.code },
      });
      const row = await tx.moneyAccount.create({
        data: {
          tenantId: t, kind: b.kind, name: b.name, unit: unit.code, accountId: acc.id, dimensionId: b.dimension ?? null,
          iban: b.iban, bankName: b.bankName, network: b.network, address: b.address, provider: b.provider,
        },
      });
      await audit(tx, ctx.actor, "MONEY_ACCOUNT_CREATED", t, { id: row.id, kind: b.kind, unit: unit.code, account: code });
      return { row, code };
    });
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
  async function buildCtx(tenant: Tenant, date: string, lines: z.infer<typeof entryBody>["lines"]): Promise<BuildCtx | null> {
    const base = tenant.baseCurrency;
    if (!base) return null;
    const t = tenant.id;
    const [accounts, money, dims, assets] = await Promise.all([
      db.account.findMany({ where: { tenantId: t } }),
      db.moneyAccount.findMany({ where: { tenantId: t, id: { in: lines.flatMap((l) => (l.moneyAccount ? [l.moneyAccount] : [])) } } }),
      db.dimension.findMany({ where: { tenantId: t } }),
      assetsOf(t),
    ]);
    const itemIds = lines.flatMap((l) => (l.item ? [l.item] : []));
    const cpIds = lines.flatMap((l) => (l.counterparty ? [l.counterparty] : []));
    const [items, cps] = await Promise.all([
      itemIds.length ? db.item.findMany({ where: { tenantId: t, id: { in: itemIds } }, select: { id: true } }) : [],
      cpIds.length ? db.counterparty.findMany({ where: { tenantId: t, id: { in: cpIds } }, select: { id: true } }) : [],
    ]);
    const ref = (a: Account) => ({ id: a.id, code: a.code, postable: a.postable, archived: !!a.archivedAt, unit: a.unit });
    const accById = new Map(accounts.map((a) => [a.id, ref(a)]));
    const moneyMap = new Map(money.map((m) => [m.id, { id: m.id, accountId: m.accountId, unit: m.unit, archived: !!m.archivedAt, dimensionId: m.dimensionId }]));
    // Единицы строк, которым нужен курс, — найденные одним запросом на единицу.
    const unitsNeeded = new Set<string>();
    for (const l of lines) {
      if (l.rate !== undefined || l.baseAmount !== undefined) continue;
      const u = l.unit ?? (l.moneyAccount ? moneyMap.get(l.moneyAccount)?.unit : undefined)
        ?? (l.account ? accounts.find((a) => a.code === l.account)?.unit ?? undefined : undefined);
      if (u && u.toUpperCase() !== base) unitsNeeded.add(u.toUpperCase());
    }
    const day = new Date(date);
    const from = new Date(day.getTime() - RATE_MAX_AGE_DAYS * 86_400_000);
    const rates = new Map<string, Dec>();
    for (const u of unitsNeeded) {
      const r = await db.rate.findFirst({
        where: { tenantId: t, unit: u, quote: base, date: { lte: day, gte: from } }, orderBy: { date: "desc" },
      });
      if (r) rates.set(u, r.rate);
    }
    return {
      baseCurrency: base,
      baseDecimals: fiatDecimals(base),
      accountsByCode: new Map(accounts.map((a) => [a.code, ref(a)])),
      accountsById: accById,
      money: moneyMap,
      unit: (c) => resolveUnit(c, assets),
      rateOf: (u) => rates.get(u) ?? null,
      dims: new Map(dims.map((d) => [d.id, { id: d.id, kind: d.kind, parentId: d.parentId, archived: !!d.archivedAt }])),
      items: new Set(items.map((i) => i.id)),
      counterparties: new Set(cps.map((c) => c.id)),
    };
  }

  async function periodClosed(tx: Tx | PrismaClient, tenantId: string, date: string) {
    const p = await tx.period.findUnique({ where: { tenantId_month: { tenantId, month: monthOf(date) } } });
    return !!p?.closedAt;
  }

  function dateGuard(date: string): string | null {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    return date > tomorrow ? "date_future" : null;
  }

  async function planLimitHit(tenant: Tenant): Promise<boolean> {
    const plan = await db.plan.findUnique({ where: { key: tenant.planKey } });
    const lim = (plan?.limits as { documentsPerMonth?: number | null } | null)?.documentsPerMonth;
    if (!lim) return false;
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return (await db.entry.count({ where: { tenantId: tenant.id, createdAt: { gte: start } } })) >= lim;
  }

  app.post("/v1/entries", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(entryBody, req.body, reply); if (!b) return;
    const t = ctx.tenant;
    const hash = bodyHash(b);
    if (b.externalId) {
      const prev = await db.entry.findUnique({ where: { tenantId_externalId: { tenantId: t.id, externalId: b.externalId } }, include: ENTRY_INCLUDE });
      if (prev) {
        if (prev.bodyHash !== hash) return fail(reply, 409, "external_id_conflict");
        return { ok: true, created: false, entry: entryView(prev) };
      }
    }
    const date = parseDate(b.date);
    if (!date) return fail(reply, 400, "date_invalid");
    const dg = dateGuard(date); if (dg) return fail(reply, 400, dg);
    if (!t.baseCurrency) return fail(reply, 409, "base_currency_required");
    if (await periodClosed(db, t.id, date)) return fail(reply, 409, "period_closed");
    if (await planLimitHit(t)) return fail(reply, 402, "plan_limit");
    // Ключ плана → код счёта организации. Код и ключ разом — спор двух ответов.
    const keyed = b.lines.filter((l) => l.accountKey);
    if (keyed.some((l) => l.account)) return fail(reply, 400, "account_and_key");
    let lines = b.lines;
    if (keyed.length) {
      const rows = await db.account.findMany({
        where: { tenantId: t.id, systemKey: { in: [...new Set(keyed.map((l) => l.accountKey!))] } },
        select: { systemKey: true, code: true },
      });
      const byKey = new Map(rows.map((r) => [r.systemKey!, r.code]));
      const missing = b.lines.findIndex((l) => l.accountKey && !byKey.has(l.accountKey));
      if (missing >= 0) return fail(reply, 400, "account_key_unknown", { line: missing + 1 });
      lines = b.lines.map((l) => (l.accountKey ? { ...l, account: byKey.get(l.accountKey)!, accountKey: undefined } : l));
    }
    const bctx = await buildCtx(t, date, lines);
    if (!bctx) return fail(reply, 409, "base_currency_required");
    const built = buildLines(lines, bctx, b.dimensions ?? []);
    if (!Array.isArray(built)) return fail(reply, 400, built.code, { line: built.line, detail: built.detail });
    try {
      const e = await db.$transaction(async (tx) => {
        if (await periodClosed(tx, t.id, date)) throw Object.assign(new Error("period_closed"), { statusCode: 409, code409: "period_closed" });
        const { entrySeq } = await tx.tenant.update({ where: { id: t.id }, data: { entrySeq: { increment: 1 } }, select: { entrySeq: true } });
        const entry = await tx.entry.create({
          data: {
            tenantId: t.id, number: entrySeq, date: new Date(date), memo: b.memo ?? null, externalId: b.externalId ?? null,
            bodyHash: hash, docRef: b.docRef ?? undefined, actorKind: ctx.actor.kind, actorId: ctx.actor.id,
          },
        });
        for (const l of built) {
          await tx.line.create({
            data: {
              entryId: entry.id, tenantId: t.id, date: new Date(date), n: l.n, accountId: l.accountId, side: l.side,
              amount: l.amount, unit: l.unit, baseAmount: l.baseAmount, rate: l.rate, qty: l.qty,
              itemId: l.itemId, counterpartyId: l.counterpartyId, moneyAccountId: l.moneyAccountId, memo: l.memo,
              dimensions: { create: l.dims.map((d) => ({ dimensionId: d.dimensionId, kind: d.kind })) },
            },
          });
        }
        return tx.entry.findUniqueOrThrow({ where: { id: entry.id }, include: ENTRY_INCLUDE });
      });
      return reply.code(201).send({ ok: true, created: true, entry: entryView(e) });
    } catch (err) {
      const c = (err as { code?: string }).code;
      if (c === "P2002" && b.externalId) {
        const prev = await db.entry.findUnique({ where: { tenantId_externalId: { tenantId: t.id, externalId: b.externalId } }, include: ENTRY_INCLUDE });
        if (prev) return prev.bodyHash === hash
          ? { ok: true, created: false, entry: entryView(prev) }
          : fail(reply, 409, "external_id_conflict");
      }
      if ((err as { code409?: string }).code409) return fail(reply, 409, (err as { code409: string }).code409);
      throw err;
    }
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
    const t = ctx.tenant;
    const orig = await db.entry.findFirst({ where: { id: req.params.id, tenantId: t.id }, include: ENTRY_INCLUDE });
    if (!orig) return fail(reply, 404, "not_found");
    if (orig.reversesId) return fail(reply, 409, "is_reversal");
    if (orig.reversedBy) return fail(reply, 409, "already_reversed");
    const date = b.date ? parseDate(b.date) : new Date().toISOString().slice(0, 10);
    if (!date) return fail(reply, 400, "date_invalid");
    const dg = dateGuard(date); if (dg) return fail(reply, 400, dg);
    if (date < iso(orig.date)) return fail(reply, 400, "date_before_original");
    if (await periodClosed(db, t.id, date)) return fail(reply, 409, "period_closed");
    const raw = await db.line.findMany({ where: { entryId: orig.id }, orderBy: { n: "asc" }, include: { dimensions: true } });
    try {
      const e = await db.$transaction(async (tx) => {
        const { entrySeq } = await tx.tenant.update({ where: { id: t.id }, data: { entrySeq: { increment: 1 } }, select: { entrySeq: true } });
        const entry = await tx.entry.create({
          data: {
            tenantId: t.id, number: entrySeq, date: new Date(date), memo: b.memo ?? `Storno #${orig.number}`,
            externalId: b.externalId ?? null, reversesId: orig.id, actorKind: ctx.actor.kind, actorId: ctx.actor.id,
          },
        });
        for (const l of raw) {
          await tx.line.create({
            data: {
              entryId: entry.id, tenantId: t.id, date: new Date(date), n: l.n, accountId: l.accountId, side: reverseSide(l.side),
              amount: l.amount, unit: l.unit, baseAmount: l.baseAmount, rate: l.rate, qty: l.qty, itemId: l.itemId,
              counterpartyId: l.counterpartyId, moneyAccountId: l.moneyAccountId, memo: l.memo,
              dimensions: { create: l.dimensions.map((d) => ({ dimensionId: d.dimensionId, kind: d.kind })) },
            },
          });
        }
        return tx.entry.findUniqueOrThrow({ where: { id: entry.id }, include: ENTRY_INCLUDE });
      });
      return reply.code(201).send({ ok: true, entry: entryView(e) });
    } catch (err) {
      if ((err as { code?: string }).code === "P2002") return fail(reply, 409, "already_reversed");
      throw err;
    }
  });

  // ── Периоды ─────────────────────────────────────────────────────────────
  app.get("/v1/periods", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await db.period.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { month: "desc" } });
    return { ok: true, periods: rows.map((p) => ({
      month: p.month, closed: !!p.closedAt, closed_at: p.closedAt?.toISOString() ?? null,
      reopened_at: p.reopenedAt?.toISOString() ?? null, reopen_reason: p.reopenReason,
    })) };
  });

  app.post<{ Params: { month: string } }>("/v1/periods/:month/close", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const month = req.params.month;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(reply, 400, "month_invalid");
    if (month >= new Date().toISOString().slice(0, 7)) return fail(reply, 409, "month_not_over");
    const t = ctx.tenant.id;
    const p = await db.period.findUnique({ where: { tenantId_month: { tenantId: t, month } } });
    if (p?.closedAt) return fail(reply, 409, "already_closed");
    await db.period.upsert({
      where: { tenantId_month: { tenantId: t, month } },
      create: { tenantId: t, month, closedAt: new Date(), closedBy: ctx.actor.id },
      update: { closedAt: new Date(), closedBy: ctx.actor.id },
    });
    await audit(db, ctx.actor, "PERIOD_CLOSED", t, { month });
    return { ok: true };
  });

  app.post<{ Params: { month: string } }>("/v1/periods/:month/reopen", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(reasonOnly, req.body, reply); if (!b) return;
    const t = ctx.tenant.id;
    const p = await db.period.findUnique({ where: { tenantId_month: { tenantId: t, month: req.params.month } } });
    if (!p?.closedAt) return fail(reply, 409, "not_closed");
    await db.period.update({
      where: { tenantId_month: { tenantId: t, month: p.month } },
      data: { closedAt: null, reopenedAt: new Date(), reopenReason: b.reason },
    });
    await audit(db, ctx.actor, "PERIOD_REOPENED", t, { month: p.month, reason: b.reason });
    return { ok: true };
  });

  // ── Отчёт: оборотно-сальдовая ведомость ─────────────────────────────────
  app.get<{ Querystring: { from?: string; to?: string; dimension?: string } }>(
    "/v1/reports/trial-balance", async (req, reply) => {
      const ctx = await tenantCtx(req, reply); if (!ctx) return;
      const from = parseDate(req.query.from ?? "");
      const to = parseDate(req.query.to ?? "");
      if (!from || !to || from > to) return fail(reply, 400, "period_invalid");
      const report = await trialBalance(db, ctx.tenant.id, from, to, req.query.dimension);
      return { ok: true, base_currency: ctx.tenant.baseCurrency, from, to, ...report };
    });
}


/** Сальдо счёта в его единице (дебет минус кредит). Счёт денег — в одной единице. */
export async function accountBalance(db: PrismaClient, accountId: string): Promise<Dec> {
  return (await unitBalances(db, [accountId])).get(accountId) ?? new Dec(0);
}

export async function unitBalances(db: PrismaClient, accountIds: string[]): Promise<Map<string, Dec>> {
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
export async function trialBalance(db: PrismaClient, tenantId: string, from: string, to: string, dimension?: string) {
  const dimWhere = dimension ? { dimensions: { some: { dimensionId: dimension } } } : {};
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

