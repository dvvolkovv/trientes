import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Dec } from "./money.js";
import type { CoreDeps } from "./routes.js";
import {
  createStockDoc, itemCard, listStockDocs, readStockDoc, reverseStockDoc, setStockMethod, stockDocView, stockReport, updateItem,
  type StockFail,
} from "./stock.js";
import { parseDate } from "./journal.js";

// API склада ключом организации (слайс LI). Кто сделал — слово клиента (`by`).

const amount = z.union([z.string(), z.number()]);
const by = z.string().trim().max(120).optional();
const docBody = z.object({
  kind: z.enum(["RECEIPT", "ISSUE", "TRANSFER", "COUNT"]),
  date: z.string().optional(),
  warehouse: z.string().trim().max(40).nullable().optional(),
  toWarehouse: z.string().trim().max(40).nullable().optional(),
  account: z.string().trim().max(40).optional(),
  reason: z.string().trim().max(20).optional(),
  note: z.string().max(500).optional(),
  externalId: z.string().trim().min(1).max(120).optional(),
  lines: z.array(z.object({ item: z.string().trim().max(40), qty: amount.optional(), price: amount.optional(), cost: amount.optional(), counted: amount.optional() })).min(1, "lines_required").max(200, "too_many_lines"),
  by,
});
const itemPatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  uom: z.string().trim().min(1).max(20).regex(/^[a-z_]+$/, "uom_invalid").optional(),
  trackStock: z.boolean().optional(),
  archived: z.boolean().optional(),
  by,
});

const s = (d: Dec | null) => (d == null ? null : d.toString());

export function registerStock(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: StockFail) =>
    fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);

  app.get<{ Querystring: { at?: string } }>("/v1/stock", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const at = req.query.at ? parseDate(req.query.at) : undefined;
    if (req.query.at && !at) return fail(reply, 400, "date_invalid");
    const r = await stockReport(db, ctx.tenant, at ?? undefined);
    return {
      ok: true, at: r.to, method: r.method,
      items: r.rows.map((x) => ({
        id: x.id, name: x.name, uom: x.uom, gtin: x.gtin, archived: x.archived, qty: x.qty.toString(), cost: x.cost.toString(),
        book: x.book.toString(), average: s(x.average), last_move: x.lastMove,
        by_warehouse: x.byWarehouse.map((w) => ({ warehouse: w.warehouse, qty: w.qty.toString() })),
      })),
      inventory_book: r.inventoryBook.toString(), items_book: r.itemsBook.toString(), without_item: r.withoutItem.toString(), total_cost: r.totalCost.toString(),
    };
  });

  app.get<{ Params: { id: string } }>("/v1/stock/items/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const item = await db.item.findFirst({ where: { id: req.params.id, tenantId: ctx.tenant.id } });
    if (!item) return fail(reply, 404, "not_found");
    const moves = await itemCard(db, ctx.tenant.id, item.id);
    return { ok: true, item, moves: moves.map((m) => ({ entry: m.entryId, number: m.number, date: m.date, side: m.side, qty: m.qty.toString(), base: m.base.toString(), warehouse: m.warehouse, memo: m.memo })) };
  });

  app.patch<{ Params: { id: string } }>("/v1/items/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(itemPatch, req.body, reply); if (!b) return;
    const r = await updateItem(db, ctx.tenant, ctx.actor, req.params.id, { ...b, byName: b.by });
    return r.ok ? { ok: true, item: r.item } : err(reply, r);
  });

  app.put("/v1/stock/method", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ method: z.string(), by }), req.body, reply); if (!b) return;
    const r = await setStockMethod(db, ctx.tenant, ctx.actor, b.method, b.by);
    return r.ok ? { ok: true, method: b.method } : err(reply, r);
  });

  app.get("/v1/stock/docs", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    return { ok: true, docs: (await listStockDocs(db, ctx.tenant.id)).map(stockDocView) };
  });

  app.post("/v1/stock/docs", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(docBody, req.body, reply); if (!b) return;
    const r = await createStockDoc(db, ctx.tenant, ctx.actor, { ...b, byName: b.by });
    return r.ok ? reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, doc: stockDocView(r.doc) }) : err(reply, r);
  });

  app.get<{ Params: { id: string } }>("/v1/stock/docs/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const d = await readStockDoc(db, ctx.tenant.id, req.params.id);
    return d ? { ok: true, doc: stockDocView(d) } : fail(reply, 404, "not_found");
  });

  app.post<{ Params: { id: string } }>("/v1/stock/docs/:id/reverse", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(z.object({ reason: z.string().max(500), by }), req.body, reply); if (!b) return;
    const r = await reverseStockDoc(db, ctx.tenant, ctx.actor, req.params.id, { reason: b.reason, byName: b.by });
    return r.ok ? { ok: true, doc: stockDocView(r.doc) } : err(reply, r);
  });
}
