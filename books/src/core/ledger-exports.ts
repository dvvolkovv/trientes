import type { PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { Dec } from "./money.js";
import {
  DATEV_HINTS, mergeSourceRequisites, parseRequisites, REQUISITE_KEYS, parseSettings, readSettings,
  type DatevSettings, type ExpEntry, type ExportSettings, type Requisites, type Target,
} from "./ledger-formats.js";

// Чтение проводок для выгрузок и запись настроек (слайс KR). Одно чтение на экран и на
// файл: иначе экран обещал бы файл, которого маршрут не соберёт.

/** Потолок строк одного файла. Обрезать проводки нельзя — файл разошёлся бы с книгой. */
export const EXPORT_MAX_LINES = 100_000;

export async function loadExportEntries(db: PrismaClient, tenantId: string, from: string, to: string): Promise<{ entries: ExpEntry[]; tooMany: boolean }> {
  const lines = await db.line.findMany({
    where: { tenantId, date: { gte: new Date(from), lte: new Date(to) } },
    orderBy: [{ entry: { number: "asc" } }, { n: "asc" }],
    take: EXPORT_MAX_LINES + 1,
    include: {
      account: { select: { code: true, name: true, type: true } },
      entry: { select: { number: true, date: true, memo: true, reversesId: true } },
    },
  });
  if (lines.length > EXPORT_MAX_LINES) return { entries: [], tooMany: true };
  const byNo = new Map<number, ExpEntry>();
  for (const l of lines) {
    let e = byNo.get(l.entry.number);
    if (!e) {
      e = { number: l.entry.number, date: l.entry.date.toISOString().slice(0, 10), memo: l.entry.memo, isReversal: !!l.entry.reversesId, lines: [] };
      byNo.set(e.number, e);
    }
    e.lines.push({ code: l.account.code, name: l.account.name, type: l.account.type, side: l.side, base: new Dec(l.baseAmount.toString()), memo: l.memo });
  }
  return { entries: [...byNo.values()], tooMany: false };
}

export const tenantRequisites = (t: Tenant): Requisites => ({
  legalName: t.legalName, registrationNumber: t.registrationNumber, taxNumber: t.taxNumber,
  street: t.street, city: t.city, postalCode: t.postalCode,
});

/**
 * Сохранение настроек цели. Форма показывает только счета с проводками в периоде, поэтому
 * названные прежде соответствия других счетов сохраняются; пустое поле снимает своё.
 * У DATEV при отметке `fill` пустое поле берёт подсказку плана по ключу нашего счёта.
 */
export async function saveExportSettings(
  db: PrismaClient, tenant: Tenant, actor: Actor, target: Target,
  input: { fields: Record<string, unknown>; accounts: Record<string, string>; fillHints?: boolean; byName?: string | null },
): Promise<{ ok: true } | { ok: false; code: string; account?: string }> {
  const rows = await db.account.findMany({ where: { tenantId: tenant.id }, select: { code: true, systemKey: true, postable: true } });
  const known = new Set(rows.filter((r) => r.postable).map((r) => r.code));
  const prev = readSettings(tenant.exportSettings)[target]?.accounts ?? {};
  const merged: Record<string, string> = { ...prev };
  for (const [code, v] of Object.entries(input.accounts)) {
    if (!known.has(code)) continue;
    if (String(v).trim() === "") delete merged[code]; else merged[code] = v;
  }
  const chart = String(input.fields.chart ?? "");
  if (target === "datev" && input.fillHints && (chart === "SKR03" || chart === "SKR04")) {
    const hints = DATEV_HINTS[chart];
    for (const r of rows) if (r.postable && r.systemKey && hints[r.systemKey] && !merged[r.code] && r.code in input.accounts) merged[r.code] = hints[r.systemKey];
  }
  const p = parseSettings(target, { ...input.fields, accounts: merged }, known);
  if (!p.ok) return { ok: false, code: p.reason, account: p.account };
  const all = readSettings(tenant.exportSettings) as Record<string, unknown>;
  all[target] = p.value;
  await db.tenant.update({ where: { id: tenant.id }, data: { exportSettings: all as object } });
  await audit(db, actor, "EXPORT_SETTINGS_SET", tenant.id, {
    name: input.byName ?? undefined, target, accounts: Object.keys(p.value.accounts).length,
    ...(target === "datev" ? { chart: (p.value as DatevSettings).chart } : {}),
  });
  return { ok: true };
}

export async function saveRequisites(db: PrismaClient, tenant: Tenant, actor: Actor, input: Record<string, unknown>, byName?: string | null) {
  const p = parseRequisites(input);
  if (!p.ok) return { ok: false as const, code: p.reason, field: p.field };
  // Своя правка сильнее источника: изменённое поле источник больше не обновляет.
  const cur = tenantRequisites(tenant);
  const fromSource = tenant.requisitesFromSource.filter((k) => cur[k as keyof Requisites] === p.value[k as keyof Requisites]);
  await db.tenant.update({ where: { id: tenant.id }, data: { ...p.value, requisitesFromSource: fromSource } });
  await audit(db, actor, "REQUISITES_SET", tenant.id, { name: byName ?? undefined });
  return { ok: true as const };
}

/** Реквизиты от источника (Trientes): только пустые поля и поля, записанные им же. */
export async function applySourceRequisites(db: PrismaClient, tenant: Tenant, actor: Actor, input: Record<string, unknown>) {
  const present = Object.fromEntries(REQUISITE_KEYS.filter((k) => k in input).map((k) => [k, input[k] ?? ""]));
  const p = parseRequisites(present);
  if (!p.ok) return { ok: false as const, code: p.reason, field: p.field };
  const incoming = Object.fromEntries(REQUISITE_KEYS.filter((k) => k in input).map((k) => [k, p.value[k]])) as Partial<Requisites>;
  const m = mergeSourceRequisites(tenantRequisites(tenant), tenant.requisitesFromSource, incoming);
  const same = m.fromSource.join() === tenant.requisitesFromSource.join();
  if (m.changed.length || !same) {
    await db.tenant.update({ where: { id: tenant.id }, data: { ...m.value, requisitesFromSource: m.fromSource } });
  }
  if (m.changed.length) await audit(db, actor, "REQUISITES_FROM_SOURCE", tenant.id, { fields: m.changed });
  return { ok: true as const, changed: m.changed, requisites: m.value, fromSource: m.fromSource };
}

export type { ExportSettings };
