import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PanelUser, PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { limitsOf } from "../billing.js";
import { applyUserAction, effectiveRole, manageDenial, type UserAction } from "../core/panel-users.js";
import { formatDate, panelLocale, ymd } from "./format.js";
import { h, page, type PageCtx } from "./html.js";
import { t } from "./i18n.js";
import { form, messageOf, type Sess } from "./forms.js";

// Люди и роли в панели (слайс KQ). Права называет источник; организация только сужает их.
// Смотрят список все, менять доступ может тот, кого источник назвал управляющим, — не себе
// и не другому управляющему. Правило одно — `manageDenial`, его читают экран и действие.

export type UserPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ACTIONS: readonly UserAction[] = ["limit", "unlimit", "block", "unblock", "end_sessions"];

export function registerUserPages(app: FastifyInstance, d: UserPageDeps) {
  const { db, path, session, send, ctxOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  app.get<{ Querystring: { e?: string; ok?: string; done?: string } }>("/panel/users", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const now = new Date();
    const [users, live, plan] = await Promise.all([
      db.panelUser.findMany({ where: { tenantId: s.tenantId }, orderBy: [{ blockedAt: { sort: "asc", nulls: "first" } }, { lastSeenAt: "desc" }] }),
      db.panelSession.groupBy({ by: ["userRef"], where: { tenantId: s.tenantId, endedAt: null, expiresAt: { gt: now } }, _count: { _all: true } }),
      db.plan.findUnique({ where: { key: s.tenant.planKey } }),
    ]);
    const liveOf = new Map(live.map((x) => [x.userRef, x._count._all]));
    const max = plan ? limitsOf(plan.limits).users : null;
    const taken = users.filter((u) => !u.blockedAt).length;
    const me = { userRef: s.userRef, manager: s.manager };
    const roleWord = (u: PanelUser) => t(L, effectiveRole(u.platformRole, u.roleCap) === "EDIT" ? "users_word_edit" : "users_word_view");
    const flash = req.query.done ? h`<div class="msg ok">${t(L, `users_done_${req.query.done}` as "users_done_limit")}</div>` : "";

    const card = (u: PanelUser) => {
      const canManage = !manageDenial(me, u);
      const sessions = liveOf.get(u.userRef) ?? 0;
      const btn = (action: UserAction, label: Parameters<typeof t>[1], ghost = true) =>
        h`<form class="inline" method="post" action="${path(`users/${u.id}/${action}`)}">${csrfField(s)}<button type="submit" class="small${ghost ? " ghost" : ""}">${t(L, label)}</button></form>`;
      const actions = !canManage ? "" : u.blockedAt
        ? h`<div class="row">${btn("unblock", "users_unblock", false)}</div>`
        : h`<div class="row">
${u.roleCap ? btn("unlimit", "users_unlimit") : u.platformRole === "EDIT" ? btn("limit", "users_limit") : ""}
${sessions ? btn("end_sessions", "users_end_sessions") : ""}
</div>
<details><summary>${t(L, "users_block")}</summary><form class="f" method="post" action="${path(`users/${u.id}/block`)}">${csrfField(s)}
<label>${t(L, "users_block_reason")}<input name="reason" required minlength="3" maxlength="300"></label><button type="submit" class="ghost">${t(L, "users_block_btn")}</button></form></details>`;
      return h`<div class="card">
<div><b>${u.userName}</b>${u.userRef === s.userRef ? h` · <span class="muted">${t(L, "users_you")}</span>` : ""}${u.manager ? h` · ${t(L, "users_manager")}` : ""}${u.advisor ? h` · ${t(L, "users_advisor")}` : ""}</div>
<div>${u.blockedAt ? h`<b class="bad">${t(L, "users_blocked", { who: u.blockedBy ?? "", d: formatDate(ymd(u.blockedAt), L) })}</b>` : h`${t(L, "users_role")}: <b>${roleWord(u)}</b>${u.roleCap ? h` · <span class="muted">${t(L, "users_limited_note")}</span>` : ""}`}</div>
${u.blockedAt && u.blockReason ? h`<div class="muted">${t(L, "users_reason", { reason: u.blockReason })}</div>` : ""}
<div class="muted">${t(L, "users_seen", { first: formatDate(ymd(u.firstSeenAt), L), last: formatDate(ymd(u.lastSeenAt), L) })}${sessions ? h` · ${t(L, "users_sessions", { n: String(sessions) })}` : ""}</div>
${actions}</div>`;
    };

    const body = h`${flash}${messageOf(L, req.query)}
<p class="muted">${t(L, "users_intro")}</p>
<div class="card"><div><b>${t(L, "users_word_view")}</b> — ${t(L, "users_role_view")}</div><div><b>${t(L, "users_word_edit")}</b> — ${t(L, "users_role_edit")}</div><div><b>${t(L, "users_manager")}</b> — ${t(L, "users_role_manager")}</div></div>
<p class="muted">${max ? t(L, "users_seats", { n: String(taken), max: String(max) }) : t(L, "users_seats_free", { n: String(taken) })}</p>
${s.manager ? "" : h`<p class="muted">${t(L, "users_not_manager")}</p>`}
${users.length ? users.map(card) : h`<p class="muted">${t(L, "users_none")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_users"), body, "users"));
  });

  app.post<{ Params: { id: string; action: string } }>("/panel/users/:id/:action", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const back = path("users");
    const f = form(req.body);
    if (f.get("csrf") !== csrfOf(s)) return reply.redirect(`${back}?e=csrf`, 303);
    const action = req.params.action as UserAction;
    if (!ACTIONS.includes(action)) return reply.redirect(`${back}?e=not_found`, 303);
    const plan = await db.plan.findUnique({ where: { key: s.tenant.planKey } });
    const r = await applyUserAction(db, s.tenantId, { userRef: s.userRef, userName: s.userName, manager: s.manager }, req.params.id, action, {
      reason: f.get("reason") ?? "",
      maxUsers: plan ? limitsOf(plan.limits).users : null,
    });
    return reply.redirect(r.ok ? `${back}?done=${action}` : `${back}?e=${r.code}`, 303);
  });
}
