import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assetBookCheck, assetView, createAsset, disposeAsset, listAssets, readAsset, runDepreciation, type AssetFail } from "./fixed-assets.js";
import { fiatDecimals } from "./units.js";
import type { CoreDeps } from "./routes.js";

// API основных средств ключом организации (шаг 7, слайс KN). Кто сделал — слово клиента
// API (`by`): у ключа организации нет человека.

const amount = z.union([z.string(), z.number()]);
const by = z.string().trim().max(120).optional();
const createBody = z.object({
  name: z.string().trim().min(1).max(200), inventoryNo: z.string().trim().max(40).optional(),
  acquiredOn: z.string(), inServiceOn: z.string().optional(), bookedOn: z.string().optional(),
  cost: amount, salvage: amount.optional(), lifeMonths: z.union([z.number(), z.string()]),
  priorDepreciation: amount.optional(), creditAccount: z.string().trim().max(40).optional(), by,
});
const runBody = z.object({ month: z.string(), by });
const disposeBody = z.object({ date: z.string(), note: z.string().max(500).optional(), by });

export function registerAssets(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps) {
  const err = (reply: Parameters<typeof fail>[0], r: AssetFail) =>
    fail(reply, r.status, r.code, r.line || r.detail ? { line: r.line, detail: r.detail } : undefined);
  const dpOf = (base: string | null) => fiatDecimals(base ?? "EUR");

  app.get("/v1/fixed-assets", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const dp = dpOf(ctx.tenant.baseCurrency);
    const [rows, check] = await Promise.all([listAssets(db, ctx.tenant.id), assetBookCheck(db, ctx.tenant.id)]);
    return {
      ok: true, fixed_assets: rows.map((a) => assetView(a, dp)),
      book_check: Object.fromEntries(Object.entries(check).map(([k, v]) => [k, v.toString()])),
    };
  });

  app.post("/v1/fixed-assets", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(createBody, req.body, reply); if (!b) return;
    const r = await createAsset(db, ctx.tenant, ctx.actor, { ...b, byName: b.by });
    return r.ok ? reply.code(201).send({ ok: true, fixed_asset: assetView(r.asset, dpOf(ctx.tenant.baseCurrency)) }) : err(reply, r);
  });

  app.get<{ Params: { id: string } }>("/v1/fixed-assets/:id", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const a = await readAsset(db, ctx.tenant.id, req.params.id);
    if (!a) return fail(reply, 404, "not_found");
    return { ok: true, fixed_asset: assetView(a, dpOf(ctx.tenant.baseCurrency)) };
  });

  app.post<{ Params: { id: string } }>("/v1/fixed-assets/:id/dispose", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(disposeBody, req.body, reply); if (!b) return;
    const r = await disposeAsset(db, ctx.tenant, ctx.actor, { id: req.params.id, date: b.date, note: b.note, byName: b.by });
    return r.ok ? { ok: true, fixed_asset: assetView(r.asset, dpOf(ctx.tenant.baseCurrency)) } : err(reply, r);
  });

  app.post("/v1/depreciation", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(runBody, req.body, reply); if (!b) return;
    const r = await runDepreciation(db, ctx.tenant, ctx.actor, { month: b.month, byName: b.by });
    return r.ok ? r : err(reply, r);
  });
}
