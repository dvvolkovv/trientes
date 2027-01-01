/**
 * Ключ админа Trientes Books (слайс KM) — только для страновых пакетов: подсказки правит
 * владелец платформы с экрана `/admin/country-profiles/books`. Адрес — тот же локальный
 * `BOOKS_API_URL`, наружу админ-двери сервиса закрыты nginx.
 */
const TIMEOUT_MS = 15_000;

export function booksAdminConfigured(): boolean {
  return !!process.env.BOOKS_API_URL && !!process.env.BOOKS_ADMIN_KEY;
}

export async function booksAdminCall(method: "GET" | "PUT" | "POST", path: string, body?: unknown) {
  const base = process.env.BOOKS_API_URL!.replace(/\/$/, "");
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.BOOKS_ADMIN_KEY}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  let json: Record<string, unknown> & { ok?: boolean; code?: string; line?: number } = {};
  try { json = await res.json(); } catch { json = { ok: false, code: "not_json" }; }
  return { status: res.status, body: json };
}

export type BooksLabel = { en: string; ru: string };
export type BooksParam = { key: string; group: string; type: string; label: BooksLabel; options: { value: string; label: BooksLabel }[] | null };
export type BooksPackValue = { value: unknown; text: string; source: string | null; note: Record<string, string> | null };
export type BooksPack = {
  country: string; currency: string; status: "DRAFT" | "VERIFIED"; checked_on: string;
  verified_by: string | null; verified_at: string | null; edited_keys: string[]; edited_at: string | null; edited_by: string | null;
  values: Record<string, BooksPackValue>;
};
export type BooksPacksView = { groups: { key: string; label: BooksLabel }[]; params: BooksParam[]; help: { rates: BooksLabel; list: BooksLabel }; packs: BooksPack[] };

export async function readBooksPacks(): Promise<BooksPacksView | null> {
  if (!booksAdminConfigured()) return null;
  try {
    const r = await booksAdminCall("GET", "/admin/country-packs");
    return r.status === 200 && r.body.ok ? (r.body as unknown as BooksPacksView) : null;
  } catch { return null; }
}

// ── Админка продаж Trientes Books (слайс KO) ───────────────────────────────

export type BooksLimits = { users: number | null; documentsPerMonth: number | null; countries: number | null; features: string[] };
export type BooksPlan = {
  key: string; name: string; active: boolean; limits: BooksLimits; price: string | null; currency: string;
  period: "MONTH" | "YEAR"; trial_days: number; paid: boolean; tenants: number;
};
export type BooksBillingState = "free" | "trial" | "paid" | "due" | "lapsed";
export type BooksBilling = { state: BooksBillingState; until: string | null; plan_since: string; trial_ends_at: string | null; paid_until: string | null };
export type BooksTenantRow = {
  id: string; name: string; status: "ACTIVE" | "SUSPENDED"; plan: string; country: string | null; base_currency: string | null;
  source: string | null; external_id: string | null; created_at: string; suspended_at: string | null; suspend_reason: string | null;
  billing: BooksBilling; usage: { documents_month: number; users: number }; open_invoices?: number;
};
export type BooksBillingInvoice = {
  id: string; number: number; plan: string; period_from: string; period_to: string; amount: string; currency: string;
  status: "ISSUED" | "PAID" | "VOID"; issued_at: string; due_at: string; issued_by: string | null;
  paid_at: string | null; paid_ref: string | null; paid_by: string | null; void_at: string | null; void_reason: string | null;
};
export type BooksTenantCard = {
  tenant: BooksTenantRow; plan: BooksPlan | null; billing: BooksBilling; usage: { documents_month: number; users: number };
  next_period: { from: string; to: string } | null; invoices: BooksBillingInvoice[];
  events: { action: string; actor: string; at: string; meta: unknown }[];
};

export async function readBooksSales(): Promise<{ plans: BooksPlan[]; tenants: BooksTenantRow[]; truncated: boolean } | null> {
  if (!booksAdminConfigured()) return null;
  try {
    const [p, t] = await Promise.all([booksAdminCall("GET", "/admin/plans"), booksAdminCall("GET", "/admin/tenants")]);
    if (!p.body.ok || !t.body.ok) return null;
    return { plans: p.body.plans as BooksPlan[], tenants: t.body.tenants as BooksTenantRow[], truncated: !!t.body.truncated };
  } catch { return null; }
}

export async function readBooksTenant(id: string): Promise<BooksTenantCard | null> {
  if (!booksAdminConfigured() || !/^[a-z0-9]{10,40}$/.test(id)) return null;
  try {
    const r = await booksAdminCall("GET", `/admin/tenants/${id}`);
    return r.status === 200 && r.body.ok ? (r.body as unknown as BooksTenantCard) : null;
  } catch { return null; }
}

// ── Предложения консультантов в общий пакет (слайс LC) ─────────────────────

export type BooksProposal = {
  id: string; country: string; key: string; text: string; source: string | null; note: string | null; status: string;
  proposed_by: { src: string; name: string }; created_at: string;
  supports: { src: string; name: string; note: string | null; at: string }[]; backers: number;
};

export async function readBooksProposals(): Promise<BooksProposal[] | null> {
  if (!booksAdminConfigured()) return null;
  try {
    const r = await booksAdminCall("GET", "/admin/country-proposals");
    return r.status === 200 && r.body.ok ? (r.body.proposals as BooksProposal[]) : null;
  } catch { return null; }
}
