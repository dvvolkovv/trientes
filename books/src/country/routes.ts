import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import type { CoreDeps } from "../core/routes.js";
import { readNote, readPackValues, valueToText, PARAMS, GROUPS } from "./params.js";
import { cw } from "../panel/country-words.js";
import { deleteOwnTaxCode, readTaxCodeBook, setOwnTaxCode, setPackTaxCodes, setTaxCodeDisabled, taxCodeJson } from "./tax-code-book.js";
import { readTaxCodes } from "./tax-codes.js";
import { readReturnForm } from "./return-form.js";
import { setPackReturnForm } from "../core/vat-return.js";
import { decideProposal, proposalJson, proposalsOf } from "./proposals.js";
import { readRules, ruleJson, seedPacks, setPackValue, setTenantRule, verifyPack, type RuleFail } from "./rules.js";

// Правила страны (слайс KM): организация читает подсказки пакета и пишет своё значение;
// админ (ключ админа, только с машины) правит подсказки и подписывает пакет.

const by = z.string().trim().min(1, "by_required").max(120);
const ruleBody = z.object({ text: z.string().max(4000).nullable(), note: z.string().max(500).optional(), by: by.optional() });
const packBody = z.object({
  text: z.string().max(4000).nullable(), source: z.string().max(300).optional(), note: z.string().max(500).optional(),
  note_locale: z.string().max(2).optional(), currency: z.string().max(3).optional(), by: by.optional(),
});
const codeBody = z.object({
  kind: z.string().max(30), direction: z.string().max(10).optional(), rate: z.union([z.number(), z.string().max(8)]).nullable().optional(),
  from: z.string().max(10).optional(), to: z.string().max(10).optional(),
  name: z.union([z.string().max(120), z.record(z.string(), z.string().max(120))]).optional(),
  source: z.string().max(300).optional(), reportAs: z.string().max(16).nullable().optional(), by: by.optional(),
});
const packCodesBody = z.object({ codes: z.array(z.unknown()).max(60), by: by.optional() });
const packFormBody = z.object({ form: z.unknown(), by: by.optional() });
const decideBody = z.object({ accept: z.boolean(), reason: z.string().max(500).optional(), by });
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

  // ── Налоговые коды (слайс KZ) ────────────────────────────────────────────
  app.get<{ Querystring: { locale?: string } }>("/v1/tax-codes", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const book = await readTaxCodeBook(db, ctx.tenant);
    const loc = req.query.locale ?? ctx.tenant.locale;
    return { ok: true, country: book.country, pack_source: book.packSource, codes: book.codes.map((c) => taxCodeJson(c, loc)) };
  });

  app.put<{ Params: { code: string } }>("/v1/tax-codes/:code", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const b = parse(codeBody, req.body, reply); if (!b) return;
    const r = await setOwnTaxCode(db, ctx.tenant, ctx.actor, { ...b, code: req.params.code }, b.by);
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { code: string } }>("/v1/tax-codes/:code/disable", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await setTaxCodeDisabled(db, ctx.tenant, ctx.actor, req.params.code, true);
    return r.ok ? r : err(reply, r);
  });

  app.post<{ Params: { code: string } }>("/v1/tax-codes/:code/enable", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await setTaxCodeDisabled(db, ctx.tenant, ctx.actor, req.params.code, false);
    return r.ok ? r : err(reply, r);
  });

  app.delete<{ Params: { code: string } }>("/v1/tax-codes/:code", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const r = await deleteOwnTaxCode(db, ctx.tenant, ctx.actor, req.params.code);
    return r.ok ? r : err(reply, r);
  });

  app.put<{ Params: { country: string } }>("/admin/country-packs/:country/tax-codes", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const b = parse(packCodesBody, req.body, reply); if (!b) return;
    const r = await setPackTaxCodes(db, d.admin, req.params.country, b.codes, b.by);
    return r.ok ? r : fail(reply, r.status, r.code, "index" in r && r.index !== undefined ? { index: r.index } : undefined);
  });

  app.put<{ Params: { country: string } }>("/admin/country-packs/:country/return-form", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const b = parse(packFormBody, req.body, reply); if (!b) return;
    const r = await setPackReturnForm(db, d.admin, req.params.country, b.form ?? null, b.by);
    return r.ok ? r : fail(reply, r.status, r.code, r.at ? { at: r.at } : undefined);
  });

  // ── Админ: предложения консультантов (слайс LC) ──────────────────────────
  app.get<{ Querystring: { status?: string; country?: string } }>("/admin/country-proposals", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const st = req.query.status === "all" ? undefined : (["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN"].includes(req.query.status ?? "") ? req.query.status : "PENDING");
    const country = /^[A-Za-z]{2}$/.test(req.query.country ?? "") ? req.query.country!.toUpperCase() : undefined;
    const rows = await proposalsOf(db, { ...(st ? { status: st as "PENDING" } : {}), ...(country ? { country } : {}) });
    const pending = await db.countryProposal.groupBy({ by: ["country"], where: { status: "PENDING" }, _count: { _all: true } });
    return { ok: true, proposals: rows.map(proposalJson), pending_by_country: Object.fromEntries(pending.map((x) => [x.country, x._count._all])) };
  });

  app.post<{ Params: { id: string } }>("/admin/country-proposals/:id/decide", async (req, reply) => {
    if (!d.adminOk(req, reply)) return;
    const b = parse(decideBody, req.body, reply); if (!b) return;
    const r = await decideProposal(db, d.admin, req.params.id, { accept: b.accept, reason: b.reason, byName: b.by });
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

export function packJson(p: { country: string; currency: string; status: string; checkedOn: string; verifiedBy: string | null; verifiedAt: Date | null; values: unknown; editedKeys: string[]; editedAt: Date | null; editedBy: string | null; taxCodes?: unknown; returnForm?: unknown }) {
  const v = readPackValues(p.values);
  return {
    country: p.country, currency: p.currency, status: p.status, checked_on: p.checkedOn,
    verified_by: p.verifiedBy, verified_at: p.verifiedAt?.toISOString() ?? null,
    tax_codes: readTaxCodes(p.taxCodes),
    return_form: readReturnForm(p.returnForm),
    edited_keys: p.editedKeys, edited_at: p.editedAt?.toISOString() ?? null, edited_by: p.editedBy,
    values: Object.fromEntries(Object.entries(v).map(([k, e]) => {
      const def = PARAMS.find((p) => p.key === k)!;
      return [k, { value: e.value, text: valueToText(def, e.value), source: e.source ?? null, note: readNote(e.note) }];
    })),
  };
}
export type { PrismaClient };
