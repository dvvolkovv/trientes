import type { PrismaClient, Tenant } from "@prisma/client";
import { readRules } from "../country/rules.js";
import { changedSince, type RulesSnapshot } from "../country/snapshot.js";
import { readTaxCodeBook } from "../country/tax-code-book.js";
import { formatDate, type PanelLocale } from "./format.js";
import { h, type Html } from "./html.js";
import { t } from "./i18n.js";

/** Строка «правила на день закрытия» у отчётов закрытого периода (слайс LD). */
export async function snapshotNote(db: PrismaClient, tenant: Tenant, snap: RulesSnapshot | null, L: PanelLocale): Promise<Html | ""> {
  if (!snap) return "";
  const [book, codes] = await Promise.all([readRules(db, tenant), readTaxCodeBook(db, tenant)]);
  const now = Object.fromEntries(book.rules.filter((r) => r.from !== "none").map((r) => [r.def.key, r.effective]));
  const changed = changedSince(snap, now, codes.codes);
  return h`<div class="card"><p class="ok">${t(L, "rules_snapshot", { date: formatDate(snap.takenAt.slice(0, 10), L) })}</p>${changed ? h`<p class="bad">${t(L, "rules_changed")}</p>` : ""}</div>`;
}
