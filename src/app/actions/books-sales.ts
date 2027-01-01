"use server";

import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/authz/guard";
import { prisma } from "@/lib/prisma";
import { booksAdminCall, booksAdminConfigured } from "@/lib/books/admin";

/**
 * Админка продаж Trientes Books (слайс KO): тарифы, подписка организации, счета за период.
 * Пишет сервис, сайт лишь зовёт его админ-дверь ключом владельца платформы.
 */

export type SalesResult = { ok: true } | { ok: false; code: string };
const ID = /^[a-z0-9]{10,40}$/;

async function who(): Promise<string | null> {
  const g = await requireOwner();
  if (!g.ok) return null;
  const u = await prisma.user.findUnique({ where: { id: g.userId }, select: { username: true, name: true } });
  return u?.username ? `@${u.username}` : u?.name ?? g.userId;
}

async function call(method: "PUT" | "POST", path: string, body: Record<string, unknown>): Promise<SalesResult> {
  const me = await who();
  if (!me) return { ok: false, code: "forbidden" };
  if (!booksAdminConfigured()) return { ok: false, code: "not_configured" };
  try {
    const r = await booksAdminCall(method, path, { ...body, by: me });
    revalidatePath("/[locale]/admin/books", "page");
    return r.body.ok ? { ok: true } : { ok: false, code: r.body.code ?? "failed" };
  } catch {
    return { ok: false, code: "service_silent" };
  }
}

export async function saveBooksPlan(input: {
  key: string; name: string; price: string; currency: string; period: "MONTH" | "YEAR"; trialDays: number; active: boolean;
  users: number | null; documentsPerMonth: number | null;
}): Promise<SalesResult> {
  return call("PUT", "/admin/plans", {
    key: input.key.trim(), name: input.name, price: input.price, currency: input.currency, period: input.period,
    trialDays: input.trialDays, active: input.active,
    limits: { users: input.users, documentsPerMonth: input.documentsPerMonth, countries: null, features: [] },
  });
}

export async function setBooksTenantPlan(id: string, planKey: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("PUT", `/admin/tenants/${id}/plan`, { planKey });
}

export async function setBooksTrial(id: string, days: number, reason: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("POST", `/admin/tenants/${id}/trial`, { days, reason });
}

export async function setBooksTenantStatus(id: string, suspend: boolean, reason: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("POST", `/admin/tenants/${id}/${suspend ? "suspend" : "resume"}`, { reason });
}

export async function issueBooksInvoice(id: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("POST", `/admin/tenants/${id}/billing-invoices`, {});
}

export async function payBooksInvoice(id: string, ref: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("POST", `/admin/billing-invoices/${id}/pay`, { ref });
}

export async function voidBooksInvoice(id: string, reason: string): Promise<SalesResult> {
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  return call("POST", `/admin/billing-invoices/${id}/void`, { reason });
}
