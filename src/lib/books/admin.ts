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
