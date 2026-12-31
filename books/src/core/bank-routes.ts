import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  MAX_STATEMENT_BYTES, autoMatch, createBankAccount, deleteStatement, ignoreLine, importStatement, lineCandidates, lineView,
  listBankAccounts, listStatements, matchLine, openInvoices, postLine, readStatement, reconcile, statementView, undoLine, type BankFail,
} from "./bank.js";
import type { InvFail } from "./invoices.js";
import type { CoreDeps } from "./routes.js";

// API выписок ключом организации (шаг 5, слайс KJ). Файл приходит текстом в JSON (`file`)
// или в base64 (`file_base64`) — MT940 бывает не в UTF-8. Кто действовал — слово клиента (`by`).

const by = z.string().trim().min(1, "by_required").max(120);
const accountBody = z.object({ name: z.string().trim().min(1).max(120), unit: z.string().trim().max(3).optional(), iban: z.string().max(40).optional(), bankName: z.string().max(120).optional(), by: by.optional() });
const importBody = z.object({
  file: z.string().max(MAX_STATEMENT_BYTES * 2).optional(),
  file_base64: z.string().max(Math.ceil(MAX_STATEMENT_BYTES * 1.4)).optional(),
  format: z.enum(["CAMT053", "MT940"]).optional(),
  by,
}).refine((v) => !!v.file !== !!v.file_base64, "file_required");
const matchBody = z.object({ invoice: z.string().trim().min(1).max(40), by });
const postBody = z.object({ account: z.string().trim().min(1).max(40), counterparty: z.string().trim().max(40).optional(), memo: z.string().max(300).optional(), by });
const ignoreBody = z.object({ reason: z.string().max(300), by });
const byBody = z.object({ by });

export function registerBank(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: BankFail | InvFail) =>
    fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);

  app.get("/v1/bank-accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await listBankAccounts(db, ctx.tenant.id);
    return { ok: true, bank_accounts: rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, iban: r.iban, bank: r.bank, balance: r.balance.toString(), open_lines: r.open, last_statement: r.last?.id ?? null })) };
  });

  app.post("/v1/bank-accounts", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(accountBody, req.body, reply); if (!b) return;
    const r = await createBankAccount(db, ctx.tenant, ctx.actor, { name: b.name, unit: b.unit, iban: b.iban, bankName: b.bankName, byName: b.by });
    return r.ok ? reply.code(201).send(r) : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/bank-accounts/:id/statements", { bodyLimit: MAX_STATEMENT_BYTES * 3 }, async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(importBody, req.body, reply); if (!b) return;
    const file = b.file_base64 ? new Uint8Array(Buffer.from(b.file_base64, "base64")) : b.file!;
    const r = await importStatement(db, ctx.tenant, ctx.actor, { moneyAccount: req.params.id, file, format: b.format, byName: b.by });
    if (!r.ok) return err(reply, r);
    return reply.code(201).send({ ok: true, statement: statementView(r.statement), lines: r.lines, duplicates: r.duplicates });
  });

  app.get<{ Querystring: { bank_account?: string } }>("/v1/bank-statements", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const rows = await listStatements(db, ctx.tenant.id, req.query.bank_account, 200);
    return { ok: true, statements: rows.map((r) => ({ ...statementView(r.row), open_lines: r.open })) };
  });

  app.get<{ Params: { id: string } }>("/v1/bank-statements/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const st = await readStatement(db, ctx.tenant.id, req.params.id);
    if (!st) return fail(reply, 404, "not_found");
    return { ok: true, statement: statementView(st, await reconcile(db, st)), lines: st.lines.map(lineView) };
  });

  app.delete<{ Params: { id: string } }>("/v1/bank-statements/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await deleteStatement(db, ctx.tenant, ctx.actor, req.params.id, b.by);
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/bank-statements/:id/auto-match", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await autoMatch(db, ctx.tenant, ctx.actor, req.params.id, b.by);
    return r.ok ? r : err(reply, r);
  });

  app.get<{ Params: { id: string } }>("/v1/bank-lines/:id/candidates", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const l = await db.bankLine.findFirst({ where: { id: req.params.id, tenantId: ctx.tenant.id } });
    if (!l) return fail(reply, 404, "not_found");
    const list = lineCandidates(l, await openInvoices(db, ctx.tenant.id, l.unit));
    return { ok: true, candidates: list.map((c) => ({ invoice: c.invoice.id, kind: c.invoice.kind, number: c.invoice.number, counterparty: c.invoice.counterpartyName, due: c.invoice.due.toString(), score: c.score, reasons: c.reasons })) };
  });

  app.post<{ Params: { id: string } }>("/v1/bank-lines/:id/match", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(matchBody, req.body, reply); if (!b) return;
    const r = await matchLine(db, ctx.tenant, ctx.actor, req.params.id, b.invoice, b.by);
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/bank-lines/:id/post", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(postBody, req.body, reply); if (!b) return;
    const r = await postLine(db, ctx.tenant, ctx.actor, req.params.id, { account: b.account, counterparty: b.counterparty, memo: b.memo, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/bank-lines/:id/ignore", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(ignoreBody, req.body, reply); if (!b) return;
    const r = await ignoreLine(db, ctx.tenant, ctx.actor, req.params.id, { reason: b.reason, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { id: string } }>("/v1/bank-lines/:id/undo", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(byBody, req.body, reply); if (!b) return;
    const r = await undoLine(db, ctx.tenant, ctx.actor, req.params.id, b.by);
    return r.ok ? r : err(reply, r);
  });
}
