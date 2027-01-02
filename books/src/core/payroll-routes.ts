import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { CoreDeps } from "./routes.js";
import {
  createEmployee, draftRun, editLine, employeeView, listEmployees, listRuns, payRun, payrollRates, postRun, readRun, runView, unpostRun,
  updateEmployee, type PayFail,
} from "./payroll.js";

// API зарплаты ключом организации (слайс LJ). Кто сделал — слово клиента (`by`).

const amount = z.union([z.string(), z.number()]);
const by = z.string().trim().max(120).optional();
const empBody = z.object({
  name: z.string().max(200).optional(), position: z.string().max(120).optional(),
  startDate: z.string().optional(), endDate: z.string().nullable().optional(), payType: z.enum(["MONTHLY", "HOURLY"]).optional(),
  grossMonthly: amount.optional(), hourlyRate: amount.optional(), iban: z.string().max(40).optional(),
  taxId: z.string().max(40).optional(), socialNo: z.string().max(40).optional(), note: z.string().max(500).optional(), by,
});
const lineBody = z.object({ hours: amount.nullable().optional(), gross: amount.nullable().optional(), siEmployee: amount.nullable().optional(), tax: amount.nullable().optional(), siEmployer: amount.nullable().optional(), by });

export function registerPayroll(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: PayFail) => fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);

  app.get("/v1/employees", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    return { ok: true, employees: (await listEmployees(db, ctx.tenant.id)).map(employeeView) };
  });
  app.post("/v1/employees", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(empBody, req.body, reply); if (!b) return;
    const r = await createEmployee(db, ctx.tenant, ctx.actor, { ...b, byName: b.by });
    return r.ok ? reply.code(201).send({ ok: true, employee: employeeView(r.employee) }) : err(reply, r);
  });
  app.patch<{ Params: { id: string } }>("/v1/employees/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(empBody, req.body, reply); if (!b) return;
    const r = await updateEmployee(db, ctx.tenant, ctx.actor, req.params.id, { ...b, byName: b.by });
    return r.ok ? { ok: true, employee: employeeView(r.employee) } : err(reply, r);
  });

  app.get("/v1/payroll/rates", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await payrollRates(db, ctx.tenant);
    return { ok: true, rates: JSON.parse(JSON.stringify(r)) };
  });
  app.get("/v1/payroll", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    return { ok: true, runs: (await listRuns(db, ctx.tenant.id)).map(runView) };
  });
  app.get<{ Params: { month: string } }>("/v1/payroll/:month", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await readRun(db, ctx.tenant.id, req.params.month);
    return r ? { ok: true, run: runView(r) } : fail(reply, 404, "not_found");
  });
  app.post<{ Params: { month: string } }>("/v1/payroll/:month/draft", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ by }), req.body ?? {}, reply); if (!b) return;
    const r = await draftRun(db, ctx.tenant, ctx.actor, req.params.month, b.by);
    return r.ok ? { ok: true, run: runView(r.run) } : err(reply, r);
  });
  app.patch<{ Params: { month: string; employee: string } }>("/v1/payroll/:month/lines/:employee", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(lineBody, req.body, reply); if (!b) return;
    const r = await editLine(db, ctx.tenant, ctx.actor, req.params.month, req.params.employee, { ...b, byName: b.by });
    if (!r.ok) return err(reply, r);
    return { ok: true, run: runView((await readRun(db, ctx.tenant.id, req.params.month))!) };
  });
  app.post<{ Params: { month: string } }>("/v1/payroll/:month/post", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ by }), req.body ?? {}, reply); if (!b) return;
    const r = await postRun(db, ctx.tenant, ctx.actor, req.params.month, b.by);
    return r.ok ? { ok: true, run: runView(r.run) } : err(reply, r);
  });
  app.post<{ Params: { month: string } }>("/v1/payroll/:month/unpost", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ reason: z.string().max(500), by }), req.body, reply); if (!b) return;
    const r = await unpostRun(db, ctx.tenant, ctx.actor, req.params.month, { reason: b.reason, byName: b.by });
    return r.ok ? { ok: true, run: runView(r.run) } : err(reply, r);
  });
  app.post<{ Params: { month: string } }>("/v1/payroll/:month/pay", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ what: z.enum(["net", "dues"]), moneyAccount: z.string().trim().min(1).max(40), date: z.string().optional(), by }), req.body, reply); if (!b) return;
    const r = await payRun(db, ctx.tenant, ctx.actor, req.params.month, { ...b, byName: b.by });
    return r.ok ? { ok: true, run: runView(r.run) } : err(reply, r);
  });
}
