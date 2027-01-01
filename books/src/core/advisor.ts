import type { PrismaClient, Tenant } from "@prisma/client";
import { closeChecklist, periodList } from "./close.js";
import { openItemsOf } from "./close-rules.js";
import { vatFiling } from "./vat.js";

// Клиенты налогового консультанта (слайс LB). Своей связи «консультант — клиент» у сервиса
// нет и не будет: кого звать консультантом, называет источник при входе (у Trientes — член
// команды с правом на налоги, но не владелец, правило HO). Поэтому клиенты — это
// организации того же источника, где человек входил консультантом и где организация его
// не закрыла. Вошёл однажды — клиент виден; закрыли доступ — пропал тем же чтением.

/** Завершившиеся месяцы от первого до прошлого, не закрытые (или открытые обратно). Чистая. */
export function unclosedMonths(first: string, closed: ReadonlySet<string>, now: Date): string[] {
  const current = now.toISOString().slice(0, 7);
  const out: string[] = [];
  let [y, m] = first.split("-").map(Number);
  for (let guard = 0; guard < 600; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key >= current) break;
    if (!closed.has(key)) out.push(key);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export type AdvisorClient = {
  tenant: Pick<Tenant, "id" | "externalId" | "name" | "country" | "baseCurrency">;
  role: "VIEW" | "EDIT";
  lastClosed: string | null;
  /** Незакрытые завершившиеся месяцы, старые первыми. */
  openMonths: string[];
  /** Лист проверки самого старого незакрытого месяца: что мешает закрыть его. */
  checklist: { month: string; items: { key: string; count: number }[] } | null;
  vat: { kind: string; due: string | null };
  lastSeenAt: Date;
};

export const ADVISOR_CLIENTS_MAX = 100;

export async function advisorClients(db: PrismaClient, source: string, userRef: string, locale = "en", now = new Date()): Promise<AdvisorClient[]> {
  const seats = await db.panelUser.findMany({
    where: { userRef, advisor: true, blockedAt: null, tenant: { source, status: "ACTIVE" } },
    include: { tenant: true },
    orderBy: { lastSeenAt: "desc" },
    take: ADVISOR_CLIENTS_MAX,
  });
  return Promise.all(seats.map(async (u) => {
    const t = u.tenant;
    const { first, rows } = await periodList(db, t);
    const closed = new Set([...rows.values()].filter((p) => p.closedAt && !p.reopenedAt).map((p) => p.month));
    const open = unclosedMonths(first, closed, now);
    const lastClosed = [...closed].sort().at(-1) ?? null;
    const [checklist, vat] = await Promise.all([
      open.length ? closeChecklist(db, t, open[0]).then((c) => ({ month: open[0], items: openItemsOf(c).map((i) => ({ key: i.key, count: i.count })) })) : Promise.resolve(null),
      vatFiling(db, t, locale),
    ]);
    return {
      tenant: { id: t.id, externalId: t.externalId, name: t.name, country: t.country, baseCurrency: t.baseCurrency },
      role: u.roleCap === "VIEW" ? "VIEW" : u.platformRole,
      lastClosed, openMonths: open, checklist, vat, lastSeenAt: u.lastSeenAt,
    };
  }));
}

export const advisorClientJson = (c: AdvisorClient) => ({
  tenant_id: c.tenant.id,
  external_id: c.tenant.externalId,
  name: c.tenant.name,
  country: c.tenant.country,
  base_currency: c.tenant.baseCurrency,
  role: c.role,
  last_closed: c.lastClosed,
  open_months: c.openMonths,
  checklist: c.checklist,
  vat: c.vat,
  last_seen_at: c.lastSeenAt.toISOString(),
});
