import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  PAY_MANY_MAX, agingReport, cancelInvoice, createInvoice, deleteDraft, invoiceView, issueInvoice, listInvoices, payInvoice,
  payInvoices, readInvoice, reversePayment, type InvFail, type ListFilter,
} from "./invoices.js";
import { LETTER_LOCALES, readDebtors, recordReminder } from "./reminders.js";
import type { CoreDeps } from "./routes.js";
import { E_PROFILES, endpointText, type EProfile } from "./einvoice.js";
import { einvoiceFile, einvoiceFileName, readSellerSettings, saveBuyer, saveInvoiceE, saveSellerSettings } from "./einvoice-store.js";

// API счетов ключом организации (шаг 5, слайс KI). Кто действовал — слово клиента API
// (`by`): у ключа организации нет человека.

const by = z.string().trim().min(1, "by_required").max(120);
const amount = z.union([z.string(), z.number()]);
const lineBody = z.object({
  description: z.string().max(300),
  qty: amount.optional(),
  price: amount,
  taxPercent: amount.optional(),
  account: z.string().trim().max(40).optional(),
  item: z.string().trim().max(40).optional(),
});
const createBody = z.object({
  kind: z.enum(["SALE", "PURCHASE"]),
  counterparty: z.string().trim().min(1).max(40),
  date: z.string().optional(),
  dueDate: z.string().optional(),
  unit: z.string().trim().max(3).optional(),
  pricesIncludeTax: z.boolean().optional(),
  supplierRef: z.string().max(60).optional(),
  note: z.string().max(500).optional(),
  externalId: z.string().trim().min(1).max(120).optional(),
  issue: z.boolean().optional(),
  warehouse: z.string().trim().max(40).optional(),
  lines: z.array(lineBody).min(1, "lines_required").max(100, "too_many_lines"),
  by,
});
const payBody = z.object({ moneyAccount: z.string().trim().min(1).max(40), amount: amount.optional(), date: z.string().optional(), externalId: z.string().trim().min(1).max(120).optional(), by });
const byBody = z.object({ by });
const creditBody = z.object({
  date: z.string().optional(), note: z.string().max(500).optional(), externalId: z.string().trim().min(1).max(120).optional(),
  supplierRef: z.string().max(60).optional(), issue: z.boolean().optional(),
  lines: z.array(lineBody).min(1, "lines_required").max(100, "too_many_lines"), by,
});
const payManyBody = z.object({
  moneyAccount: z.string().trim().min(1).max(40), date: z.string().optional(), externalId: z.string().trim().min(1).max(120).optional(),
  allocations: z.array(z.object({ invoice: z.string().trim().min(1).max(40), amount: amount.optional() })).min(1, "allocations_required").max(PAY_MANY_MAX, "too_many"),
  by,
});
const reminderBody = z.object({ counterparty: z.string().trim().min(1).max(40), unit: z.string().trim().length(3), locale: z.enum(LETTER_LOCALES).optional(), by });
const cancelBody = z.object({ reason: z.string().max(500), by });

export function registerInvoices(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: InvFail) =>
    fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);
  const view = async (tenantId: string, id: string) => invoiceView((await readInvoice(db, tenantId, id))!);

  app.get<{ Querystring: { kind?: string; filter?: string } }>("/v1/invoices", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const kind = req.query.kind === "PURCHASE" ? "PURCHASE" : "SALE";
    const filter = (["open", "overdue", "draft", "all"] as const).find((f) => f === req.query.filter) ?? "all";
    const rows = await listInvoices(db, ctx.tenant.id, kind, filter as ListFilter);
    return { ok: true, invoices: rows.map((x) => invoiceView(x.row)) };
  });

  app.post("/v1/invoices", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(createBody, req.body, reply); if (!b) return;
    const r = await createInvoice(db, ctx.tenant, ctx.actor, { ...b, byName: b.by });
    if (!r.ok) return err(reply, r);
    if (b.issue && r.invoice.status === "DRAFT") {
      const i = await issueInvoice(db, ctx.tenant, ctx.actor, r.invoice.id, b.by);
      if (!i.ok) return err(reply, { ...i, detail: `draft:${r.invoice.id}` });
    }
    return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, invoice: await view(ctx.tenant.id, r.invoice.id) });
  });

  app.get<{ Querystring: { kind?: string } }>("/v1/reports/aging", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const kind = req.query.kind === "PURCHASE" ? "PURCHASE" : "SALE";
    const rows = await agingReport(db, ctx.tenant.id, kind);
    return {
      ok: true, kind,
      rows: rows.map((r) => ({ counterparty: r.counterparty, name: r.name, unit: r.unit, count: r.count, total: r.total.toString(), buckets: Object.fromEntries(Object.entries(r.buckets).map(([k, v]) => [k, v.toString()])) })),
    };
  });

  // ── Электронный счёт (слайс LG) ──────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { profile?: string } }>("/v1/invoices/:id/einvoice", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const profile = (req.query.profile ?? "xrechnung") as EProfile;
    if (!E_PROFILES.includes(profile)) return fail(reply, 400, "profile_invalid");
    const f = await einvoiceFile(db, ctx.tenant, req.params.id, profile);
    if (!f.ok) return f.code === "not_found" ? fail(reply, 404, "not_found") : fail(reply, 409, f.code, { blocks: f.blocks });
    return reply.header("content-type", f.contentType)
      .header("content-disposition", `attachment; filename="${einvoiceFileName(f, profile)}"`)
      .header("cache-control", "no-store").send(f.body);
  });

  app.put<{ Params: { id: string } }>("/v1/invoices/:id/einvoice", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const r = await saveInvoiceE(db, ctx.tenant, ctx.actor, req.params.id, b, typeof b.by === "string" ? b.by : null);
    return r.ok ? { ok: true } : fail(reply, r.code === "not_found" ? 404 : 400, r.code);
  });

  app.put<{ Params: { id: string } }>("/v1/counterparties/:id/einvoice", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const r = await saveBuyer(db, ctx.tenant, ctx.actor, req.params.id, b, typeof b.by === "string" ? b.by : null);
    return r.ok ? { ok: true } : fail(reply, r.code === "not_found" ? 404 : 400, r.code);
  });

  app.get("/v1/me/einvoice", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const s = readSellerSettings(ctx.tenant.einvoiceSettings);
    return { ok: true, settings: { contactName: s.contactName, contactPhone: s.contactPhone, contactEmail: s.contactEmail, endpoint: endpointText(s.endpointScheme, s.endpointId) || null, moneyAccountId: s.moneyAccountId } };
  });

  app.put("/v1/me/einvoice", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const r = await saveSellerSettings(db, ctx.tenant, ctx.actor, b, typeof b.by === "string" ? b.by : null);
    return r.ok ? { ok: true } : fail(reply, 400, r.code);
  });

  app.get<{ Params: { id: string } }>("/v1/invoices/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const inv = await readInvoice(db, ctx.tenant.id, req.params.id);
    if (!inv) return fail(reply, 404, "not_found");
    return { ok: true, invoice: invoiceView(inv) };
  });

  app.delete<{ Params: { id: string } }>("/v1/invoices/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await deleteDraft(db, ctx.tenant, ctx.actor, req.params.id, b.by);
    return r.ok ? { ok: true } : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/invoices/:id/issue", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await issueInvoice(db, ctx.tenant, ctx.actor, req.params.id, b.by);
    return r.ok ? { ok: true, invoice: await view(ctx.tenant.id, r.invoice.id) } : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/invoices/:id/payments", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(payBody, req.body, reply); if (!b) return;
    const r = await payInvoice(db, ctx.tenant, ctx.actor, req.params.id, { moneyAccount: b.moneyAccount, amount: b.amount, date: b.date, externalId: b.externalId, byName: b.by });
    if (!r.ok) return err(reply, r);
    return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, payment: r.payment.id, entry: r.payment.entryId, invoice: await view(ctx.tenant.id, req.params.id) });
  });

  app.post<{ Params: { id: string; pid: string } }>("/v1/invoices/:id/payments/:pid/reverse", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await reversePayment(db, ctx.tenant, ctx.actor, req.params.id, req.params.pid, b.by);
    if (!r.ok) return err(reply, r);
    return { ok: true, invoice: await view(ctx.tenant.id, req.params.id) };
  });

  app.post<{ Params: { id: string } }>("/v1/invoices/:id/cancel", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(cancelBody, req.body, reply); if (!b) return;
    const r = await cancelInvoice(db, ctx.tenant, ctx.actor, req.params.id, { reason: b.reason, byName: b.by });
    return r.ok ? { ok: true, invoice: await view(ctx.tenant.id, r.invoice.id) } : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/invoices/:id/credit-notes", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(creditBody, req.body, reply); if (!b) return;
    const r = await createInvoice(db, ctx.tenant, ctx.actor, { kind: "SALE", counterparty: "", lines: b.lines, date: b.date, note: b.note, externalId: b.externalId, supplierRef: b.supplierRef, byName: b.by, creditOf: req.params.id });
    if (!r.ok) return err(reply, r);
    if (b.issue && r.invoice.status === "DRAFT") {
      const i = await issueInvoice(db, ctx.tenant, ctx.actor, r.invoice.id, b.by);
      if (!i.ok) return err(reply, { ...i, detail: `draft:${r.invoice.id}` });
    }
    return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, invoice: await view(ctx.tenant.id, r.invoice.id) });
  });

  app.post("/v1/invoice-payments", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(payManyBody, req.body, reply); if (!b) return;
    const r = await payInvoices(db, ctx.tenant, ctx.actor, { moneyAccount: b.moneyAccount, date: b.date, externalId: b.externalId, allocations: b.allocations, byName: b.by });
    if (!r.ok) return err(reply, r);
    return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, entry: r.payments[0]?.entryId ?? null, payments: r.payments.map((p) => ({ id: p.id, invoice: p.invoiceId, amount: p.amount.toString() })) });
  });

  app.get("/v1/reminders", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await readDebtors(db, ctx.tenant.id);
    return {
      ok: true,
      debtors: rows.map((d) => ({
        counterparty: d.counterparty, unit: d.unit, total: d.total.toString(), next_level: d.nextLevel, last_reminder: d.lastReminder,
        invoices: d.invoices.map((i) => ({ id: i.id, number: i.number, date: i.date, due_date: i.dueDate, due: i.due.toString(), days_overdue: i.daysOverdue })),
      })),
    };
  });

  app.post("/v1/reminders", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(reminderBody, req.body, reply); if (!b) return;
    const r = await recordReminder(db, ctx.tenant, ctx.actor, { counterparty: b.counterparty, unit: b.unit.toUpperCase(), locale: b.locale ?? "en", byName: b.by });
    if (!r.ok) return err(reply, r);
    return reply.code(201).send({ ok: true, reminder: { id: r.reminder.id, level: r.reminder.level, invoices: r.reminder.invoiceIds, total: r.reminder.total.toString() } });
  });
}
