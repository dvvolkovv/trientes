import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { closeShift, createDesk, listDesks, listShifts, moveCash, openShift, readShift, shiftView, type CashFail } from "./cash.js";
import type { CoreDeps } from "./routes.js";

// API касс и смен ключом организации (шаг 5, слайс KH). Кто считал — слово клиента API
// (`cashier`): у ключа организации нет человека.

const cashier = z.string().trim().min(1, "cashier_required").max(120);
const amount = z.union([z.string(), z.number()]);
const deskBody = z.object({ name: z.string().trim().min(1).max(120), unit: z.string().trim().max(3).optional(), parent: z.string().trim().max(40).optional() });
const openBody = z.object({ count: amount, cashier });
const moveBody = z.object({ kind: z.enum(["CASH_IN", "CASH_OUT"]), amount, counter: z.string().trim().max(40).optional(), memo: z.string().max(200).optional(), cashier });
const closeBody = z.object({ cash_sales: amount.optional(), counted: amount, note: z.string().max(500).optional(), cashier });

export function registerCash(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: CashFail) =>
    fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);

  app.get("/v1/cash-desks", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    return { ok: true, cash_desks: await listDesks(db, ctx.tenant.id) };
  });

  app.post("/v1/cash-desks", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(deskBody, req.body, reply); if (!b) return;
    const r = await createDesk(db, ctx.tenant, ctx.actor, b);
    return r.ok ? reply.code(201).send(r) : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/cash-desks/:id/shifts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(openBody, req.body, reply); if (!b) return;
    const r = await openShift(db, ctx.tenant, ctx.actor, { moneyAccount: req.params.id, count: b.count, byName: b.cashier });
    return r.ok ? reply.code(201).send({ ok: true, shift: shiftView(r.shift) }) : err(reply, r);
  });

  app.get<{ Querystring: { desk?: string } }>("/v1/shifts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await listShifts(db, ctx.tenant.id, req.query.desk, 100);
    return { ok: true, shifts: rows.map(shiftView) };
  });

  app.get<{ Params: { id: string } }>("/v1/shifts/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const s = await readShift(db, ctx.tenant.id, req.params.id);
    if (!s) return fail(reply, 404, "not_found");
    return { ok: true, shift: shiftView(s) };
  });

  app.post<{ Params: { id: string } }>("/v1/shifts/:id/moves", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(moveBody, req.body, reply); if (!b) return;
    const r = await moveCash(db, ctx.tenant, ctx.actor, { shift: req.params.id, kind: b.kind, amount: b.amount, counter: b.counter, memo: b.memo, byName: b.cashier });
    return r.ok ? reply.code(201).send({ ok: true, entry: r.move.entryId }) : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/shifts/:id/close", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(closeBody, req.body, reply); if (!b) return;
    const r = await closeShift(db, ctx.tenant, ctx.actor, { shift: req.params.id, cashSales: b.cash_sales, counted: b.counted, note: b.note, byName: b.cashier });
    return r.ok ? { ok: true, shift: shiftView(r.shift) } : err(reply, r);
  });
}
