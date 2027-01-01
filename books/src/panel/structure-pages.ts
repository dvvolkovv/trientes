import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Dimension, DimensionKind, PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { DIM_KINDS, DIM_PARENT, createDimension, updateDimension } from "../core/dimensions.js";
import { panelLocale } from "./format.js";
import { h, page, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";
import type { PanelLocale } from "./format.js";

// Структура организации (слайс KU): филиалы, точки, кассы, склады, проекты, центры затрат.
// Точки Trientes заводит источник (код `tp-…`); организация относит их к филиалам, правит
// имена и архивирует. Отчёты панели режутся по аналитике вместе с её потомками.

export type StructurePageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const kindWord = (L: PanelLocale, k: DimensionKind) => t(L, `dim_kind_${k}` as PanelKey);

/** Выбор аналитики для отчёта: все живые, по видам. */
export function dimSelect(L: PanelLocale, dims: readonly Pick<Dimension, "id" | "kind" | "name" | "archivedAt">[], current: string | undefined): Html {
  const live = dims.filter((d) => !d.archivedAt || d.id === current);
  if (!live.length) return h``;
  return h`<label>${t(L, "dim_filter")}<select name="dim"><option value="">${t(L, "dim_filter_all")}</option>
${DIM_KINDS.map((k) => {
    const of = live.filter((d) => d.kind === k);
    return of.length ? h`<optgroup label="${kindWord(L, k)}">${of.map((d) => h`<option value="${d.id}"${d.id === current ? h` selected` : ""}>${d.name}</option>`)}</optgroup>` : "";
  })}</select></label>`;
}

export function registerStructurePages(app: FastifyInstance, d: StructurePageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrf = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  app.get<{ Querystring: { e?: string; ok?: string } }>("/panel/structure", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const dims = await db.dimension.findMany({ where: { tenantId: s.tenantId }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
    const byId = new Map(dims.map((x) => [x.id, x]));
    const edit = s.role === "EDIT";
    const parentOptions = (kind: DimensionKind, self?: Dimension) => {
      const allowed = DIM_PARENT[kind];
      if (!allowed) return null;
      return dims.filter((x) => allowed.includes(x.kind) && !x.archivedAt && x.id !== self?.id);
    };

    const card = (x: Dimension) => {
      const parent = x.parentId ? byId.get(x.parentId) : null;
      const opts = parentOptions(x.kind, x);
      const fromTrientes = x.code.startsWith("tp-");
      return h`<div class="card">
<div><b>${x.name}</b>${x.archivedAt ? h` · <span class="bad">${t(L, "dim_archived")}</span>` : ""}${fromTrientes ? h` · <span class="muted">${t(L, "dim_from_trientes")}</span>` : ""}</div>
<div class="muted">${t(L, "dim_code")}: <span class="mono">${x.code}</span>${parent ? h` · ${t(L, "dim_parent")}: ${parent.name}` : ""}</div>
<div class="row"><a class="btn ghost small" href="${path(`reports/pnl?dim=${x.id}`)}">${t(L, "dim_open_pnl")}</a></div>
${edit ? h`<details><summary>${t(L, "dim_edit")}</summary>
<form class="f" method="post" action="${path(`structure/${x.id}`)}">${csrf(s)}
<label>${t(L, "col_name")}<input name="name" value="${x.name}" required maxlength="200"></label>
${opts ? h`<label>${t(L, "dim_parent")}<select name="parent"><option value="">${t(L, "dim_parent_none")}</option>${opts.map((o) => h`<option value="${o.id}"${o.id === x.parentId ? h` selected` : ""}>${o.name} · ${t(L, `dim_one_${o.kind}` as PanelKey)}</option>`)}</select></label>` : ""}
<button type="submit">${t(L, "dim_save")}</button></form>
<form class="inline" method="post" action="${path(`structure/${x.id}/${x.archivedAt ? "restore" : "archive"}`)}">${csrf(s)}<button class="ghost small" type="submit">${t(L, x.archivedAt ? "dim_restore" : "dim_archive")}</button></form>
</details>` : ""}</div>`;
    };

    const groups = DIM_KINDS.map((k) => {
      const of = dims.filter((x) => x.kind === k);
      return of.length ? h`<h2>${kindWord(L, k)}</h2>${of.map(card)}` : "";
    });
    const newForm = edit ? h`<details class="card"><summary>${t(L, "dim_new")}</summary>
<form class="f" method="post" action="${path("structure")}">${csrf(s)}
<label>${t(L, "dim_kind")}<select name="kind">${DIM_KINDS.map((k) => h`<option value="${k}">${kindWord(L, k)}</option>`)}</select></label>
<label>${t(L, "col_name")}<input name="name" required maxlength="200"></label>
<label>${t(L, "dim_code_optional")}<input name="code" maxlength="40" pattern="[A-Za-z0-9._\\-]+"></label>
${dims.some((x) => !x.archivedAt) ? h`<label>${t(L, "dim_parent")}<select name="parent"><option value="">${t(L, "dim_parent_none")}</option>${dims.filter((x) => !x.archivedAt).map((o) => h`<option value="${o.id}">${o.name} · ${t(L, `dim_one_${o.kind}` as PanelKey)}</option>`)}</select></label>` : ""}
<button type="submit">${t(L, "dim_create")}</button></form></details>` : "";

    const body = h`${messageOf(L, req.query)}
<p class="muted">${t(L, "dim_intro")}</p>
${newForm}
${dims.length ? groups : h`<p class="muted">${t(L, "dim_none")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_structure"), body, "structure"));
  });

  app.post("/panel/structure", async (req, reply) => {
    const back = path("structure");
    const w = await writer(req, reply, back); if (!w) return;
    const kind = w.f.get("kind") as DimensionKind;
    const name = (w.f.get("name") ?? "").trim();
    if (!DIM_KINDS.includes(kind)) return reply.redirect(`${back}?e=dim_kind_invalid`, 303);
    if (!name || name.length > 200) return reply.redirect(`${back}?e=dim_name_required`, 303);
    let code = (w.f.get("code") ?? "").trim();
    if (code && !/^[A-Za-z0-9._-]{1,40}$/.test(code)) return reply.redirect(`${back}?e=code_invalid`, 303);
    const parent = w.f.get("parent") || null;
    const auto = !code;
    for (let i = 0; i < 20; i++) {
      if (auto) code = `${kind.toLowerCase()}-${(await db.dimension.count({ where: { tenantId: w.s.tenantId, kind } })) + 1 + i}`;
      const r = await createDimension(db, w.s.tenantId, actorOf(w.s), { kind, code, name, parent });
      if (r.ok) return reply.redirect(`${back}?ok=1`, 303);
      if (r.code !== "code_taken" || !auto) return reply.redirect(`${back}?e=${r.code}`, 303);
    }
    return reply.redirect(`${back}?e=code_taken`, 303);
  });

  app.post<{ Params: { id: string } }>("/panel/structure/:id", async (req, reply) => {
    const back = path("structure");
    const w = await writer(req, reply, back); if (!w) return;
    const name = (w.f.get("name") ?? "").trim();
    if (!name || name.length > 200) return reply.redirect(`${back}?e=dim_name_required`, 303);
    const r = await updateDimension(db, w.s.tenantId, actorOf(w.s), req.params.id, {
      name, ...(w.f.has("parent") ? { parent: w.f.get("parent") || null } : {}),
    });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  app.post<{ Params: { id: string; act: string } }>("/panel/structure/:id/:act", async (req, reply) => {
    const back = path("structure");
    const w = await writer(req, reply, back); if (!w) return;
    if (req.params.act !== "archive" && req.params.act !== "restore") return reply.redirect(`${back}?e=not_found`, 303);
    const r = await updateDimension(db, w.s.tenantId, actorOf(w.s), req.params.id, { archived: req.params.act === "archive" });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });
}
