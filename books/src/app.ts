import { applySourceRequisites, saveRequisites, tenantRequisites } from "./core/ledger-exports.js";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { PrismaClient, ApiKey, Tenant } from "@prisma/client";
import { z } from "zod";
import { adminKeyOk, bearer, hashKey, newKey } from "./keys.js";
import { audit, type Actor } from "./audit.js";
import { modulesFor } from "./profiles.js";
import { applyChart, registerCore } from "./core/routes.js";
import { registerCash } from "./core/cash-routes.js";
import { registerAssets } from "./core/asset-routes.js";
import { registerStock } from "./core/stock-routes.js";
import { registerPayroll } from "./core/payroll-routes.js";
import { registerInvoices } from "./core/invoice-routes.js";
import { registerBank } from "./core/bank-routes.js";
import { registerChain } from "./chain/routes.js";
import type { Fetcher } from "./chain/read.js";
import { registerCrypto } from "./core/crypto-routes.js";
import { registerCountry } from "./country/routes.js";
import { billingOf, registerBilling } from "./billing-routes.js";
import { limitsOf } from "./billing.js";
import { seatVerdict } from "./core/panel-users.js";
import { packCryptoMethod } from "./country/rules.js";
import { advisorClientJson, advisorClients } from "./core/advisor.js";
import { PANEL_LINK_TTL_MS, newPanelToken, panelHash, registerPanel } from "./panel/routes.js";
import {
  createTenantBody, keyBody, panelLinkBody, reasonBody, settingsBody, zodCode,
} from "./validate.js";

export type AppDeps = {
  db: PrismaClient;
  adminKey: string | undefined;
  /** Путь сервиса снаружи: `/books`, пока нет своего домена; с доменом — пусто. */
  publicBase?: string;
  /** Чтение узлов для сверки с цепью; тесты подставляют свой. */
  chainFetch?: Fetcher;
  /** Вход через источник к организации по её номеру (слайс LB): источник → шаблон адреса. */
  sourceEntry?: Record<string, string>;
};

type Ctx = { key: ApiKey; actor: Actor };

const fail = (reply: FastifyReply, status: number, code: string, extra?: Record<string, unknown>) =>
  reply.code(status).send({ ok: false, code, ...extra });

const LAST_USED_STEP_MS = 60_000;

/** Наружу у организации — только её поля, без ключей и журнала. */
export function tenantView(t: Tenant) {
  return {
    id: t.id,
    name: t.name,
    status: t.status,
    plan: t.planKey,
    country: t.country,
    base_currency: t.baseCurrency,
    profiles: t.profiles,
    locale: t.locale,
    modules: modulesFor(t.profiles),
    source: t.source,
    external_id: t.externalId,
    created_at: t.createdAt.toISOString(),
  };
}

export function buildApp({ db, adminKey, publicBase = "/books", chainFetch, sourceEntry }: AppDeps) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  const base = publicBase.replace(/\/+$/, "");
  // Формы панели (выход) отправляются браузером как urlencoded; тела у них нет смысла
  // разбирать, но без парсера Fastify отвечает 415, и кнопка «Выйти» молча не работала
  // (найдено живым прогоном KG).
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, body));
  // Загрузка выписки из панели — обычная форма с файлом. Тело остаётся буфером, разбирает
  // его страница выписок; предел свой, шире общего (64 КБ хватает всему остальному).
  app.addContentTypeParser("multipart/form-data", { parseAs: "buffer", bodyLimit: 3 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  async function keyCtx(req: FastifyRequest, reply: FastifyReply, scope: "PLATFORM" | "TENANT"): Promise<Ctx | null> {
    const raw = bearer(req.headers.authorization);
    if (!raw) { fail(reply, 401, "missing_key"); return null; }
    const key = await db.apiKey.findUnique({ where: { hash: hashKey(raw) } });
    if (!key) { fail(reply, 401, "unknown_key"); return null; }
    if (key.revokedAt) { fail(reply, 401, "key_revoked"); return null; }
    if (key.scope !== scope) { fail(reply, 403, "wrong_scope"); return null; }
    if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > LAST_USED_STEP_MS) {
      await db.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
    }
    return { key, actor: { kind: scope === "PLATFORM" ? "PLATFORM_KEY" : "TENANT_KEY", id: key.id } };
  }

  function adminOk(req: FastifyRequest, reply: FastifyReply): boolean {
    const h = req.headers.authorization;
    const given = h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
    if (!adminKeyOk(given, adminKey)) { fail(reply, 401, "admin_only"); return false; }
    return true;
  }
  const ADMIN: Actor = { kind: "ADMIN", id: null };

  function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown, reply: FastifyReply): T | null {
    const r = schema.safeParse(body ?? {});
    if (!r.success) { fail(reply, 400, zodCode(r.error)); return null; }
    return r.data;
  }

  async function planExists(key: string) {
    const p = await db.plan.findUnique({ where: { key } });
    return !!p && p.active;
  }

  app.get("/health", async () => ({ ok: true, service: "trientes-books" }));

  // ── Платформа: заводит организации своего источника ───────────────────────
  app.post("/v1/tenants", async (req, reply) => {
    const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return;
    const body = parse(createTenantBody, req.body, reply); if (!body) return;
    const source = ctx.key.source!;
    const existing = await db.tenant.findUnique({
      where: { source_externalId: { source, externalId: body.externalId } },
    });
    if (existing) return reply.code(200).send({ ok: true, created: false, tenant: tenantView(existing) });
    const planKey = body.planKey ?? "free";
    if (!(await planExists(planKey))) return fail(reply, 400, "plan_unknown");
    try {
      const tenant = await db.$transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            name: body.name, country: body.country, baseCurrency: body.baseCurrency,
            profiles: body.profiles ?? [], planKey, source, externalId: body.externalId,
            locale: body.locale ?? "en",
            // Метод монет — подсказка пакета страны (Австрия: скользящая средняя).
            cryptoMethod: (await packCryptoMethod(tx, body.country ?? null)) ?? "FIFO",
          },
        });
        // Универсальный план счетов сразу: организация без плана проводок не примет.
        await applyChart(tx, t.id, t.locale);
        await audit(tx, ctx.actor, "TENANT_CREATED", t.id, { source, externalId: body.externalId });
        return t;
      });
      return reply.code(201).send({ ok: true, created: true, tenant: tenantView(tenant) });
    } catch (e) {
      // Гонка двух заведений одной организации: проигравший читает победителя.
      if ((e as { code?: string }).code === "P2002") {
        const t = await db.tenant.findUnique({
          where: { source_externalId: { source, externalId: body.externalId } },
        });
        if (t) return reply.code(200).send({ ok: true, created: false, tenant: tenantView(t) });
      }
      throw e;
    }
  });

  async function platformTenant(ctx: Ctx, id: string) {
    const t = await db.tenant.findUnique({ where: { id } });
    // Чужой источник и выдуманный номер отвечают одинаково.
    return t && t.source === ctx.key.source ? t : null;
  }

  app.get<{ Params: { id: string } }>("/v1/tenants/:id", async (req, reply) => {
    const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return;
    const t = await platformTenant(ctx, req.params.id);
    if (!t) return fail(reply, 404, "not_found");
    const plan = await db.plan.findUnique({ where: { key: t.planKey } });
    return { ok: true, tenant: tenantView(t), billing: billingOf(plan ?? undefined, t) };
  });

  app.post<{ Params: { id: string } }>("/v1/tenants/:id/keys", async (req, reply) => {
    const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return;
    const body = parse(keyBody, req.body, reply); if (!body) return;
    const t = await platformTenant(ctx, req.params.id);
    if (!t) return fail(reply, 404, "not_found");
    if (t.status !== "ACTIVE") return fail(reply, 409, "tenant_suspended");
    const k = newKey("t");
    const row = await db.$transaction(async (tx) => {
      const r = await tx.apiKey.create({
        data: { scope: "TENANT", tenantId: t.id, name: body.name, prefix: k.prefix, hash: k.hash },
      });
      await audit(tx, ctx.actor, "TENANT_KEY_ISSUED", t.id, { keyId: r.id, name: body.name });
      return r;
    });
    return reply.code(201).send({ ok: true, key: k.key, key_id: row.id, prefix: row.prefix });
  });

  // ── Вход в панель клиента ─────────────────────────────────────────────────
  /**
   * Платформа опознала человека сама и называет его права; сервис выдаёт одноразовую
   * ссылку на две минуты. Второго пароля у человека нет и не будет: учётные записи —
   * у платформы, а не у учёта.
   */
  app.post<{ Params: { id: string } }>("/v1/tenants/:id/panel-links", async (req, reply) => {
    const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return;
    const body = parse(panelLinkBody, req.body, reply); if (!body) return;
    const t = await platformTenant(ctx, req.params.id);
    if (!t) return fail(reply, 404, "not_found");
    if (t.status !== "ACTIVE") return fail(reply, 409, "tenant_suspended");
    // Предел пользователей тарифа (слайс KO): место занимает вошедший и не закрытый
    // организацией человек (KQ). Вошедший прежде входит всегда — отказывать ему значило
    // бы запереть своего; закрытый организацией не входит вовсе.
    const plan = await db.plan.findUnique({ where: { key: t.planKey } });
    const seat = await seatVerdict(db, t.id, body.userRef, plan ? limitsOf(plan.limits).users : null);
    if (seat === "blocked") return fail(reply, 403, "user_blocked");
    if (seat === "users_limit") return fail(reply, 402, "users_limit");
    const raw = newPanelToken();
    await db.$transaction(async (tx) => {
      await tx.panelLink.create({
        data: {
          tenantId: t.id, hash: panelHash(raw), userRef: body.userRef, userName: body.userName,
          role: body.role, manager: body.manager ?? false, advisor: body.advisor ?? false, locale: body.locale ?? t.locale, expiresAt: new Date(Date.now() + PANEL_LINK_TTL_MS),
        },
      });
      await audit(tx, ctx.actor, "PANEL_LINK_ISSUED", t.id, { userRef: body.userRef, role: body.role, manager: body.manager ?? false, advisor: body.advisor ?? false });
    });
    return reply.code(201).send({ ok: true, path: `${base}/panel/enter?t=${raw}`, expires_in: PANEL_LINK_TTL_MS / 1000 });
  });

  /**
   * Клиенты консультанта (слайс LB): организации этого источника, где человек входил
   * консультантом и не закрыт. Платформа спрашивает ровно о своём человеке — номер записи у
   * неё; чужой источник видит пустой список, а не «нет такого».
   */
  app.get<{ Params: { userRef: string }; Querystring: { locale?: string } }>("/v1/advisors/:userRef/clients", async (req, reply) => {
    const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return;
    const ref = req.params.userRef;
    if (!ref || ref.length > 100) return fail(reply, 400, "user_ref_invalid");
    const list = await advisorClients(db, ctx.key.source!, ref, req.query.locale === "ru" ? "ru" : "en");
    return { ok: true, clients: list.map(advisorClientJson) };
  });

  // ── Организация своим ключом ──────────────────────────────────────────────
  /**
   * Ключ организации — или ключ платформы с заголовком `x-books-tenant`: платформа ведёт
   * учёт заведённых ею организаций, не храня у себя их ключей (секрет на каждую компанию
   * в чужой базе — лишняя поверхность). Организация чужого источника отвечает как
   * несуществующая.
   */
  async function tenantCtx(req: FastifyRequest, reply: FastifyReply) {
    const raw = bearer(req.headers.authorization);
    const onBehalf = req.headers["x-books-tenant"];
    if (raw?.startsWith("tb_p_") && typeof onBehalf === "string") {
      const ctx = await keyCtx(req, reply, "PLATFORM"); if (!ctx) return null;
      const t = await db.tenant.findUnique({ where: { id: onBehalf } });
      if (!t || t.source !== ctx.key.source) { fail(reply, 404, "not_found"); return null; }
      if (t.status !== "ACTIVE") { fail(reply, 403, "tenant_suspended"); return null; }
      return { ...ctx, tenant: t };
    }
    const ctx = await keyCtx(req, reply, "TENANT"); if (!ctx) return null;
    const t = await db.tenant.findUnique({ where: { id: ctx.key.tenantId! } });
    if (!t) { fail(reply, 404, "not_found"); return null; }
    if (t.status !== "ACTIVE") { fail(reply, 403, "tenant_suspended"); return null; }
    return { ...ctx, tenant: t };
  }

  app.get("/v1/me", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    return { ok: true, tenant: tenantView(ctx.tenant) };
  });

  /**
   * Реквизиты организации (слайс KT). Ключ платформы — это источник (Trientes): пишет только
   * пустые поля и свои; ключ организации правит как панель — своё сильнее источника.
   */
  app.put("/v1/me/requisites", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const fromSource = ctx.actor.kind === "PLATFORM_KEY";
    const r = fromSource ? await applySourceRequisites(db, ctx.tenant, ctx.actor, body) : await saveRequisites(db, ctx.tenant, ctx.actor, body);
    if (!r.ok) return fail(reply, 400, r.code, { field: r.field });
    const t = await db.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id } });
    return { ok: true, changed: "changed" in r ? r.changed : undefined, requisites: tenantRequisites(t), from_source: t.requisitesFromSource };
  });

  app.patch("/v1/me/settings", async (req, reply) => {
    const ctx = await tenantCtx(req, reply); if (!ctx) return;
    const body = parse(settingsBody, req.body, reply); if (!body) return;
    // Валюта учёта меняется, только пока нет проводок: оценки строк записаны в ней.
    if (body.baseCurrency !== undefined && body.baseCurrency !== ctx.tenant.baseCurrency) {
      if (await db.entry.count({ where: { tenantId: ctx.tenant.id } })) return fail(reply, 409, "base_currency_locked");
    }
    const t = await db.$transaction(async (tx) => {
      const u = await tx.tenant.update({ where: { id: ctx.tenant.id }, data: body });
      await audit(tx, ctx.actor, "TENANT_SETTINGS_SET", u.id, body);
      return u;
    });
    return { ok: true, tenant: tenantView(t) };
  });

  registerCore(app, { db, tenantCtx, parse, fail });
  registerCash(app, { db, tenantCtx, parse, fail });
  registerAssets(app, { db, tenantCtx, parse, fail });
  registerStock(app, { db, tenantCtx, parse, fail });
  registerPayroll(app, { db, tenantCtx, parse, fail });
  registerInvoices(app, { db, tenantCtx, parse, fail });
  registerBank(app, { db, tenantCtx, parse, fail });
  registerCrypto(app, { db, tenantCtx, parse, fail });
  registerCountry(app, { db, tenantCtx, parse, fail, adminOk, admin: ADMIN });
  registerChain(app, { db, tenantCtx, parse, fail }, chainFetch);
  registerPanel(app, { db, base, chainFetch, sourceEntry });

  // ── Админка продаж (наша сторона) ─────────────────────────────────────────
  app.post("/admin/platform-keys", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(
      z.object({ name: z.string().trim().min(1).max(80), source: z.string().trim().regex(/^[a-z0-9_-]{2,40}$/) }),
      req.body, reply,
    ); if (!body) return;
    const k = newKey("p");
    const row = await db.apiKey.create({
      data: { scope: "PLATFORM", source: body.source, name: body.name, prefix: k.prefix, hash: k.hash },
    });
    await audit(db, ADMIN, "PLATFORM_KEY_ISSUED", null, { keyId: row.id, source: body.source });
    return reply.code(201).send({ ok: true, key: k.key, key_id: row.id, prefix: row.prefix });
  });

  app.post<{ Params: { id: string } }>("/admin/keys/:id/revoke", async (req, reply) => {
    if (!adminOk(req, reply)) return;
    const body = parse(reasonBody, req.body, reply); if (!body) return;
    const r = await db.apiKey.updateMany({
      where: { id: req.params.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: body.reason },
    });
    if (r.count === 0) return fail(reply, 404, "not_found");
    await audit(db, ADMIN, "KEY_REVOKED", null, { keyId: req.params.id, reason: body.reason });
    return { ok: true };
  });

  registerBilling(app, { db, adminOk, parse, fail, admin: ADMIN, tenantView });

  app.setNotFoundHandler((_req, reply) => fail(reply, 404, "no_route"));
  app.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return fail(reply, status, "bad_request");
    console.error("[books]", err);
    return fail(reply, 500, "internal");
  });

  return app;
}
