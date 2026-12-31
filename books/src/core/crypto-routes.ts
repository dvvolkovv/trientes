import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { coinJson, postCryptoResult, readCryptoBook, setCryptoMethod, type CryptoFail } from "./crypto.js";
import { parseDate } from "./journal.js";
import type { CoreDeps } from "./routes.js";

// API криптоучёта ключом организации (шаг 6, слайс KK): книга монет на дату, метод
// себестоимости и проводка реализованного результата.

const by = z.string().trim().min(1, "by_required").max(120);
const methodBody = z.object({ method: z.enum(["FIFO", "AVERAGE"]), by: by.optional() });
const resultBody = z.object({ date: z.string(), by: by.optional() });

export function registerCrypto(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: CryptoFail) => fail(reply, r.status, r.code, r.detail ? { detail: r.detail } : undefined);

  app.get<{ Querystring: { date?: string } }>("/v1/crypto/book", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const date = req.query.date ? parseDate(req.query.date) : new Date().toISOString().slice(0, 10);
    if (!date) return fail(reply, 400, "date_invalid");
    const book = await readCryptoBook(db, ctx.tenant, date);
    if (!book) return fail(reply, 409, "base_currency_required");
    return { ok: true, date: book.date, base_currency: book.base, method: book.method, method_locked: book.locked, coins: book.coins.map(coinJson) };
  });

  app.put("/v1/crypto/method", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(methodBody, req.body, reply); if (!b) return;
    const r = await setCryptoMethod(db, ctx.tenant, ctx.actor, { method: b.method, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.post("/v1/crypto/results", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(resultBody, req.body, reply); if (!b) return;
    const r = await postCryptoResult(db, ctx.tenant, ctx.actor, { date: b.date, byName: b.by });
    if (!r.ok) return err(reply, r);
    return reply.code(r.posted.length ? 201 : 200).send({
      ok: true, short: r.short, posted: r.posted.map((p) => ({ unit: p.unit, amount: p.amount.toString(), entry: p.entryId, number: p.number })),
    });
  });
}
