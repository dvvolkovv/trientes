import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { advisorClients } from "../core/advisor.js";
import { panelLocale } from "./format.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import type { Sess } from "./forms.js";

// Клиенты консультанта (слайс LB). Страница есть только у сеанса, который источник назвал
// консультантским. Сеанс панели живёт в одной организации, поэтому перейти к другому
// клиенту — значит войти заново через источник: он снова опознает человека и снова назовёт
// его права в той организации. Своей двери «войти в соседнюю организацию» у панели нет и
// быть не может — права называет источник, а не мы.

export type ClientPageDeps = {
  db: PrismaClient;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  /** Адрес входа через источник: `null` — источник адреса не назвал. */
  entryOf: (source: string | null, externalId: string | null, locale: string) => string | null;
};

export function registerClientPages(app: FastifyInstance, d: ClientPageDeps) {
  const { db, session, send, ctxOf, entryOf } = d;

  app.get("/panel/clients", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    if (!s.advisor) return send(reply, 404, page(ctxOf(s), t(L, "nav_clients"), h`<p>${t(L, "clients_not_advisor")}</p>`, "clients"));
    const list = await advisorClients(db, s.tenant.source ?? "", s.userRef, L);
    const rows: Html[] = list.map((c) => {
      const here = c.tenant.id === s.tenantId;
      const href = here ? null : entryOf(s.tenant.source, c.tenant.externalId, L);
      // Нечего закрывать и ничего не закрыто — одна строка, а не «не закрыто · всё закрыто».
      const state = !c.lastClosed && !c.openMonths.length
        ? t(L, "clients_nothing_yet")
        : `${c.lastClosed ? t(L, "clients_last_closed", { m: c.lastClosed }) : t(L, "clients_never_closed")} · ${c.openMonths.length
          ? t(L, "clients_open_months", { n: String(c.openMonths.length), first: c.openMonths[0] })
          : t(L, "clients_all_closed")}`;
      const items = c.checklist?.items.length
        ? h`<div class="muted">${t(L, "clients_blocking", { m: c.checklist.month })} ${c.checklist.items.map((i) => t(L, `clients_item_${i.key}` as PanelKey, { n: String(i.count) })).join(" · ")}</div>`
        : raw("");
      const vat = h`<div class="muted">${t(L, `clients_vat_${c.vat.kind}` as PanelKey)}${c.vat.due ? h` · ${t(L, "clients_vat_due", { due: c.vat.due })}` : ""}</div>`;
      const act = here
        ? h`<span class="muted">${t(L, "clients_here")}</span>`
        : href ? h`<a class="btn" href="${href}">${t(L, "clients_open")}</a>` : h`<span class="muted">${t(L, "clients_no_entry")}</span>`;
      return h`<div class="card"><div><b>${c.tenant.name}</b>${c.tenant.country ? h` · ${c.tenant.country}` : ""}${c.tenant.baseCurrency ? h` · ${c.tenant.baseCurrency}` : ""} · <span class="muted">${t(L, c.role === "EDIT" ? "role_EDIT_short" : "role_VIEW")}</span></div>
<div>${state}</div>${items}${vat}<div>${act}</div></div>`;
    });
    const body = h`<p class="muted">${t(L, "clients_intro")}</p>${list.length ? rows : h`<p>${t(L, "clients_empty")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_clients"), body, "clients"));
  });
}
