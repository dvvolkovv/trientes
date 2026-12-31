import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { CoreDeps } from "../core/routes.js";
import type { Fetcher } from "./read.js";
import { checkWallet, latestChecks, setWalletChain, walletTarget } from "./reconcile.js";

// API сверки кошельков с цепью ключом организации (слайс KL).

const by = z.string().trim().min(1, "by_required").max(120);
const chainBody = z.object({ network: z.string().max(40).optional(), address: z.string().max(120), by: by.optional() });
const checkBody = z.object({ by: by.optional() }).optional();

export const checkJson = (c: { checkedAt: Date; status: string; reason: string | null; network: string; address: string; chainAmount: unknown; bookAmount: unknown; diff: unknown; height: string | null; manual: boolean }) => ({
  checked_at: c.checkedAt.toISOString(), status: c.status, reason: c.reason, network: c.network, address: c.address,
  chain: c.chainAmount == null ? null : String(c.chainAmount), book: String(c.bookAmount),
  diff: c.diff == null ? null : String(c.diff), height: c.height, manual: c.manual,
});

export function registerChain(app: FastifyInstance, { db, tenantCtx, parse, fail }: CoreDeps, fetcher?: Fetcher) {
  app.get("/v1/crypto/chain", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const t = ctx.tenant.id;
    const [wallets, assets, last] = await Promise.all([
      db.moneyAccount.findMany({ where: { tenantId: t, kind: { in: ["CRYPTO_WALLET", "EXCHANGE"] } }, orderBy: { createdAt: "asc" } }),
      db.cryptoAsset.findMany({ where: { tenantId: t } }),
      latestChecks(db, t),
    ]);
    return {
      ok: true,
      wallets: wallets.map((w) => {
        const target = walletTarget(w, assets.find((a) => a.code === w.unit) ?? null);
        const c = last.get(w.id);
        return {
          id: w.id, name: w.name, unit: w.unit, network: w.network, address: w.address,
          checkable: target.ok, skip: target.ok ? null : target.skip,
          last_check: c ? checkJson(c) : null,
        };
      }),
    };
  });

  app.put<{ Params: { id: string } }>("/v1/crypto/wallets/:id/chain", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(chainBody, req.body, reply); if (!b) return;
    const r = await setWalletChain(db, ctx.tenant.id, ctx.actor, req.params.id, { network: b.network ?? "", address: b.address, byName: b.by });
    return r.ok ? r : fail(reply, r.status, r.code);
  });

  app.post<{ Params: { id: string } }>("/v1/crypto/wallets/:id/check", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(checkBody, req.body ?? undefined, reply); if (b === null) return;
    const r = await checkWallet(db, req.params.id, { tenantId: ctx.tenant.id, manual: true, actor: ctx.actor, byName: b?.by, fetcher });
    return r.ok ? reply.code(201).send({ ok: true, check: checkJson(r.check) }) : fail(reply, r.status, r.code);
  });
}
