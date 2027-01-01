import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { BillingInvoice, Plan, PrismaClient, Tenant } from "@prisma/client";
import type { z } from "zod";
import { audit, type Actor } from "./audit.js";
import { billingState, extendPaid, isPaidPlan, limitsOf, monthStart, nextPeriod } from "./billing.js";
import { issueBillingBody, payBillingBody, planBody, reasonBody, trialBody, voidBillingBody } from "./validate.js";

/**
 * Админка продаж (слайс KO): тарифы с ценой и пробным периодом, организации с
 * использованием и состоянием подписки, счета за период. Деньги идут мимо сервиса
 * (перевод), отметку оплаты ставит человек: повторяющихся платежей в проекте нет.
 */

type Deps = {
  db: PrismaClient;
  adminOk: (req: FastifyRequest, reply: FastifyReply) => boolean;
  parse: <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown, reply: FastifyReply) => T | null;
  fail: (reply: FastifyReply, status: number, code: string, extra?: Record<string, unknown>) => unknown;
  admin: Actor;
  tenantView: (t: Tenant) => Record<string, unknown>;
};

const DUE_DAYS = 14;
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function planView(p: Plan) {
  return {
    key: p.key, name: p.name, active: p.active, limits: limitsOf(p.limits),
    price: p.price === null ? null : p.price.toFixed(2), currency: p.currency, period: p.period,
    trial_days: p.trialDays, paid: isPaidPlan(p),
  };
}

export function billingInvoiceView(b: BillingInvoice) {
  return {
    id: b.id, number: b.number, plan: b.planKey, period_from: iso(b.periodFrom), period_to: iso(b.periodTo),
    amount: b.amount.toFixed(2), currency: b.currency, status: b.status,
    issued_at: b.issuedAt.toISOString(), due_at: iso(b.dueAt), issued_by: b.issuedBy,
    paid_at: b.paidAt?.toISOString() ?? null, paid_ref: b.paidRef, paid_by: b.paidBy,
    void_at: b.voidAt?.toISOString() ?? null, void_reason: b.voidReason,
  };
}

/** Состояние подписки и использование организации — одно чтение на список и на карточку. */
export async function usageOf(db: PrismaClient, tenantIds: string[]) {
  const since = monthStart();
  const [docs, users] = await Promise.all([
    db.entry.groupBy({ by: ["tenantId"], where: { tenantId: { in: tenantIds }, createdAt: { gte: since } }, _count: { _all: true } }),
    db.panelLink.groupBy({ by: ["tenantId", "userRef"], where: { tenantId: { in: tenantIds } } }),
  ]);
  const d = new Map(docs.map((x) => [x.tenantId, x._count._all]));
  const u = new Map<string, number>();
  for (const x of users) u.set(x.tenantId, (u.get(x.tenantId) ?? 0) + 1);
  return (id: string) => ({ documents_month: d.get(id) ?? 0, users: u.get(id) ?? 0 });
}

export function billingOf(plan: Plan | undefined, t: Tenant) {
  const view = plan ? billingState(plan, t) : { state: "free" as const, until: null };
  return { ...view, plan_since: t.planSince.toISOString(), trial_ends_at: t.trialEndsAt?.toISOString() ?? null, paid_until: iso(t.paidUntil) };
}

export function registerBilling(app: FastifyInstance, { db, adminOk, parse, fail, admin, tenantView }: Deps) {
  app.get("/admin/plans", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const plans = await db.plan.findMany({ orderBy: { key: "asc" } });
    const counts = await db.tenant.groupBy({ by: ["planKey"], _count: { _all: true } });
    const c = new Map(counts.map((x) => [x.planKey, x._count._all]));
    return { ok: true, plans: plans.map((p) => ({ ...planView(p), tenants: c.get(p.key) ?? 0 })) };
  });

  app.put("/admin/plans", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(planBody, req.body, reply); if (!body) return;
    const data = {
      name: body.name, limits: body.limits, active: body.active ?? true,
      price: body.price, ...(body.currency ? { currency: body.currency } : {}),
      ...(body.period ? { period: body.period } : {}),
      ...(body.trialDays !== undefined ? { trialDays: body.trialDays } : {}),
    };
    // Тариф «free» — умолчание каждой новой организации: платным его сделать нельзя, иначе
    // все заведённые без тарифа попали бы в отсрочку, не зная об этом.
    if (body.key === "free" && body.price && Number(body.price) > 0) return fail(reply, 409, "free_plan_paid");
    if (body.key === "free" && body.active === false) return fail(reply, 409, "free_plan_required");
    const p = await db.plan.upsert({ where: { key: body.key }, create: { key: body.key, ...data }, update: data });
    await audit(db, admin, "PLAN_SET", null, { key: p.key, price: p.price?.toFixed(2) ?? null, currency: p.currency, period: p.period, trialDays: p.trialDays });
    return { ok: true, plan: planView(p) };
  });

  app.get("/admin/tenants", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const rows = await db.tenant.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
    const plans = new Map((await db.plan.findMany()).map((p) => [p.key, p]));
    const usage = await usageOf(db, rows.map((r) => r.id));
    const open = await db.billingInvoice.groupBy({ by: ["tenantId"], where: { tenantId: { in: rows.map((r) => r.id) }, status: "ISSUED" }, _count: { _all: true } });
    const o = new Map(open.map((x) => [x.tenantId, x._count._all]));
    return {
      ok: true,
      tenants: rows.map((t) => ({
        ...tenantView(t), suspended_at: t.suspendedAt?.toISOString() ?? null, suspend_reason: t.suspendReason,
        billing: billingOf(plans.get(t.planKey), t), usage: usage(t.id), open_invoices: o.get(t.id) ?? 0,
      })),
      truncated: rows.length === 500,
    };
  });

  app.get<{ Params: { id: string } }>("/admin/tenants/:id", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const t = await db.tenant.findUnique({ where: { id: req.params.id } });
    if (!t) return fail(reply, 404, "not_found");
    const [plan, invoices, events, usage] = await Promise.all([
      db.plan.findUnique({ where: { key: t.planKey } }),
      db.billingInvoice.findMany({ where: { tenantId: t.id }, orderBy: { number: "desc" }, take: 50 }),
      db.auditEvent.findMany({ where: { tenantId: t.id }, orderBy: { at: "desc" }, take: 30 }),
      usageOf(db, [t.id]),
    ]);
    const next = plan && isPaidPlan(plan) ? nextPeriod(plan.period, t.paidUntil, new Date(), t.trialEndsAt) : null;
    return {
      ok: true,
      tenant: { ...tenantView(t), suspended_at: t.suspendedAt?.toISOString() ?? null, suspend_reason: t.suspendReason },
      plan: plan ? planView(plan) : null,
      billing: billingOf(plan ?? undefined, t),
      usage: usage(t.id),
      next_period: next,
      invoices: invoices.map(billingInvoiceView),
      events: events.map((e) => ({ action: e.action, actor: e.actorKind, at: e.at.toISOString(), meta: e.meta })),
    };
  });

  for (const [path, status, action] of [
    ["suspend", "SUSPENDED", "TENANT_SUSPENDED"],
    ["resume", "ACTIVE", "TENANT_RESUMED"],
  ] as const) {
    app.post<{ Params: { id: string } }>(`/admin/tenants/:id/${path}`, async (req, reply) => {
      if (!adminOk(req, reply)) return;
      const body = parse(reasonBody, req.body, reply); if (!body) return;
      const t = await db.tenant.findUnique({ where: { id: req.params.id } });
      if (!t) return fail(reply, 404, "not_found");
      if (t.status === status) return fail(reply, 409, "already_" + status.toLowerCase());
      const u = await db.$transaction(async (tx) => {
        const x = await tx.tenant.update({
          where: { id: t.id },
          data: status === "SUSPENDED"
            ? { status, suspendedAt: new Date(), suspendReason: body.reason }
            : { status, suspendedAt: null, suspendReason: null },
        });
        await audit(tx, admin, action, t.id, { reason: body.reason });
        return x;
      });
      return { ok: true, tenant: tenantView(u) };
    });
  }

  /**
   * Смена тарифа. Пробный период даётся при переходе на платный тариф, и только тому, у
   * кого его ещё не было: иначе «сменил тариф туда-обратно» давало бы вечный пробный.
   */
  app.put<{ Params: { id: string } }>("/admin/tenants/:id/plan", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const raw = (req.body ?? {}) as { planKey?: unknown };
    if (typeof raw.planKey !== "string" || !raw.planKey.trim()) return fail(reply, 400, "plan_unknown");
    const plan = await db.plan.findUnique({ where: { key: raw.planKey.trim() } });
    if (!plan || !plan.active) return fail(reply, 400, "plan_unknown");
    const t = await db.tenant.findUnique({ where: { id: req.params.id } });
    if (!t) return fail(reply, 404, "not_found");
    if (t.planKey === plan.key) return fail(reply, 409, "same_plan");
    const now = new Date();
    const trial = isPaidPlan(plan) && plan.trialDays > 0 && !t.trialEndsAt
      ? new Date(now.getTime() + plan.trialDays * 86_400_000) : t.trialEndsAt;
    const u = await db.$transaction(async (tx) => {
      const x = await tx.tenant.update({ where: { id: t.id }, data: { planKey: plan.key, planSince: now, trialEndsAt: trial } });
      await audit(tx, admin, "TENANT_PLAN_SET", t.id, { from: t.planKey, to: plan.key, trialEndsAt: trial?.toISOString() ?? null });
      return x;
    });
    return { ok: true, tenant: tenantView(u), billing: billingOf(plan, u) };
  });

  /** Пробный период руками: продлить, дать заново или закончить (0 дней — сейчас). */
  app.post<{ Params: { id: string } }>("/admin/tenants/:id/trial", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(trialBody, req.body, reply); if (!body) return;
    const t = await db.tenant.findUnique({ where: { id: req.params.id } });
    if (!t) return fail(reply, 404, "not_found");
    const plan = await db.plan.findUnique({ where: { key: t.planKey } });
    if (!plan || !isPaidPlan(plan)) return fail(reply, 409, "plan_free");
    const until = new Date(Date.now() + body.days * 86_400_000);
    const u = await db.$transaction(async (tx) => {
      const x = await tx.tenant.update({ where: { id: t.id }, data: { trialEndsAt: until } });
      await audit(tx, admin, "TENANT_TRIAL_SET", t.id, { days: body.days, until: until.toISOString(), reason: body.reason, by: body.by ?? null });
      return x;
    });
    return { ok: true, billing: billingOf(plan, u) };
  });

  /** Счёт за следующий период. Открытый счёт у организации один: второй был бы спором сумм. */
  app.post<{ Params: { id: string } }>("/admin/tenants/:id/billing-invoices", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(issueBillingBody, req.body, reply); if (!body) return;
    const t = await db.tenant.findUnique({ where: { id: req.params.id } });
    if (!t) return fail(reply, 404, "not_found");
    const plan = await db.plan.findUnique({ where: { key: t.planKey } });
    if (!plan || !isPaidPlan(plan)) return fail(reply, 409, "plan_free");
    const inv = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${t.id} FOR UPDATE`;
      if (await tx.billingInvoice.count({ where: { tenantId: t.id, status: "ISSUED" } })) return null;
      const fresh = await tx.tenant.findUniqueOrThrow({ where: { id: t.id } });
      const p = nextPeriod(plan.period, fresh.paidUntil, new Date(), fresh.trialEndsAt);
      const due = new Date(Date.now() + DUE_DAYS * 86_400_000);
      const row = await tx.billingInvoice.create({
        data: {
          tenantId: t.id, planKey: plan.key, periodFrom: new Date(p.from), periodTo: new Date(p.to),
          amount: plan.price!, currency: plan.currency, dueAt: due, issuedBy: body.by ?? null,
        },
      });
      await audit(tx, admin, "BILLING_INVOICE_ISSUED", t.id, { number: row.number, from: p.from, to: p.to, amount: row.amount.toFixed(2), currency: row.currency });
      return row;
    });
    if (!inv) return fail(reply, 409, "invoice_open");
    return reply.code(201).send({ ok: true, invoice: billingInvoiceView(inv) });
  });

  /** Оплата отмечается человеком с номером платежа; продлевает оплаченный день. */
  app.post<{ Params: { id: string } }>("/admin/billing-invoices/:id/pay", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(payBillingBody, req.body, reply); if (!body) return;
    const r = await db.$transaction(async (tx) => {
      const inv = await tx.billingInvoice.findUnique({ where: { id: req.params.id } });
      if (!inv) return { ok: false as const, code: "not_found", status: 404 };
      const moved = await tx.billingInvoice.updateMany({
        where: { id: inv.id, status: "ISSUED" },
        data: { status: "PAID", paidAt: new Date(), paidRef: body.ref, paidBy: body.by ?? null },
      });
      if (moved.count === 0) return { ok: false as const, code: "not_open", status: 409 };
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: inv.tenantId } });
      await tx.tenant.update({ where: { id: t.id }, data: { paidUntil: extendPaid(t.paidUntil, inv.periodTo) } });
      await audit(tx, admin, "BILLING_INVOICE_PAID", t.id, { number: inv.number, ref: body.ref, by: body.by ?? null });
      return { ok: true as const, invoice: await tx.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } }) };
    });
    if (!r.ok) return fail(reply, r.status, r.code);
    return { ok: true, invoice: billingInvoiceView(r.invoice) };
  });

  /** Аннулировать можно только неоплаченный: деньги за оплаченный возвращаются вне сервиса. */
  app.post<{ Params: { id: string } }>("/admin/billing-invoices/:id/void", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(voidBillingBody, req.body, reply); if (!body) return;
    const inv = await db.billingInvoice.findUnique({ where: { id: req.params.id } });
    if (!inv) return fail(reply, 404, "not_found");
    const moved = await db.billingInvoice.updateMany({
      where: { id: inv.id, status: "ISSUED" },
      data: { status: "VOID", voidAt: new Date(), voidReason: body.reason },
    });
    if (moved.count === 0) return fail(reply, 409, "not_open");
    await audit(db, admin, "BILLING_INVOICE_VOIDED", inv.tenantId, { number: inv.number, reason: body.reason, by: body.by ?? null });
    return { ok: true, invoice: billingInvoiceView(await db.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } })) };
  });
}
