import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import type { CoreDeps } from "../core/routes.js";
import { readNote, readPackValues, valueToText, PARAMS, GROUPS } from "./params.js";
import { cw } from "../panel/country-words.js";
import { readRules, ruleJson, seedPacks, setPackValue, setTenantRule, verifyPack, type RuleFail } from "./rules.js";

// Правила страны (слайс KM): организация читает подсказки пакета и пишет своё значение;
// админ (ключ админа, только с машины) правит подсказки и подписывает пакет.

const by = z.string().trim().min(1, "by_required").max(120);
const ruleBody = z.object({ text: z.string().max(4000).nullable(), note: z.string().max(500).optional(), by: by.optional() });
const packBody = z.object({
  text: z.string().max(4000).nullable(), source: z.string().max(300).optional(), note: z.string().max(500).optional(),
  note_locale: z.string().max(2).optional(), currency: z.string().max(3).optional(), by: by.optional(),
});
const verifyBody = z.object({ verified_by: z.string().max(120).nullable(), by: by.optional() });

export function registerCountry(app: FastifyInstance, d: CoreDeps & { adminOk: (req: FastifyRequest, reply: FastifyReply) => boolean; admin: Actor }) {
  const { db, tenantCtx, parse, fail } = d;
  const err = (reply: FastifyReply, r: RuleFail) => fail(reply, r.status, r.code, r.line ? { line: r.line } : undefined);

  app.get<{ Querystring: { locale?: string } }>("/v1/country-rules", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const book = await readRules(db, ctx.tenant);
    return {
      ok: true, country: book.country,
      pack: book.pack ? { currency: book.pack.currency, status: book.pack.status, checked_on: book.pack.checkedOn, verified_by: book.pack.verifiedBy } : null,
      rules: book.rules.map((r) => ruleJson(r, req.query.locale ?? ctx.tenant.locale)),
    };
  });

  app.put<{ Params: { key: string } }>("/v1/country-rules/:key", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(ruleBody, req.body, reply); if (!b) return;
    const r = await setTenantRule(db, ctx.tenant, ctx.actor, { key: req.params.key, text: b.text, note: b.note, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.delete<{ Params: { key: string } }>("/v1/country-rules/:key", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await setTenantRule(db, ctx.tenant, ctx.actor, { key: req.params.key, text: null });
    return r.ok ? r : err(reply, r);
  });

  // ── Админ: подсказки пакетов ─────────────────────────────────────────────
  app.get("/admin/country-packs", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const rows = await db.countryPack.findMany({ orderBy: { country: "asc" } });
    // Слова параметров отдаёт сервис: второй словарь тех же ключей на сайте разошёлся бы
    // с этим (админ платформы читает их по-русски или по-английски).
    const label = (k: string) => ({ en: cw("en", k), ru: cw("ru", k) });
    return {
      ok: true,
      groups: GROUPS.map((g) => ({ key: g, label: label(`g_${g}`) })),
      params: PARAMS.map((p) => ({
        key: p.key, group: p.group, type: p.type, label: label(`p_${p.key}`),
        options: p.options ? p.options.map((o) => ({ value: o, label: label(`o_${o}`) })) : null,
      })),
      help: { rates: label("rates_help"), list: label("list_help") },
      packs: rows.map(packJson),
    };
  });

  app.get<{ Params: { country: string } }>("/admin/country-packs/:country", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const row = await db.countryPack.findUnique({ where: { country: req.params.country.toUpperCase() } });
    return row ? { ok: true, pack: packJson(row) } : fail(reply, 404, "not_found");
  });

  app.put<{ Params: { country: string; key: string } }>("/admin/country-packs/:country/:key", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const b = parse(packBody, req.body, reply); if (!b) return;
    const r = await setPackValue(db, d.admin, { country: req.params.country, key: req.params.key, text: b.text, source: b.source, note: b.note, noteLocale: b.note_locale, currency: b.currency, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { country: string } }>("/admin/country-packs/:country/verify", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const b = parse(verifyBody, req.body, reply); if (!b) return;
    const r = await verifyPack(db, d.admin, { country: req.params.country, by: b.verified_by, byName: b.by });
    return r.ok ? r : err(reply, r);
  });

  app.post("/admin/country-packs/seed", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    return { ok: true, ...(await seedPacks(db)) };
  });
}

export function packJson(p: { country: string; currency: string; status: string; checkedOn: string; verifiedBy: string | null; verifiedAt: Date | null; values: unknown; editedKeys: string[]; editedAt: Date | null; editedBy: string | null }) {
  const v = readPackValues(p.values);
  return {
    country: p.country, currency: p.currency, status: p.status, checked_on: p.checkedOn,
    verified_by: p.verifiedBy, verified_at: p.verifiedAt?.toISOString() ?? null,
    edited_keys: p.editedKeys, edited_at: p.editedAt?.toISOString() ?? null, edited_by: p.editedBy,
    values: Object.fromEntries(Object.entries(v).map(([k, e]) => {
      const def = PARAMS.find((p) => p.key === k)!;
      return [k, { value: e.value, text: valueToText(def, e.value), source: e.source ?? null, note: readNote(e.note) }];
    })),
  };
}
export type { PrismaClient };
