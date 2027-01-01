/**
 * Клиент Trientes Books (слайс KF): ключ платформы, организация — заголовком.
 *
 * Ключей организаций сайт у себя не хранит: секрет на каждое предприятие в нашей же
 * базе — лишняя поверхность, а сервис принимает ключ платформы от имени организаций её
 * источника (`x-books-tenant`). Нет адреса или ключа в окружении — синхронизации нет
 * вовсе (`not_configured`), и это не сбой.
 */

const TIMEOUT_MS = 15_000;

export type BooksResponse = { status: number; body: Record<string, unknown> & { ok?: boolean; code?: string } };

export function booksConfigured(): boolean {
  return !!process.env.BOOKS_API_URL && !!process.env.BOOKS_PLATFORM_KEY;
}

export async function booksCall(
  method: "GET" | "POST" | "PATCH" | "PUT",
  path: string,
  opts: { tenant?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<BooksResponse> {
  const base = process.env.BOOKS_API_URL!.replace(/\/$/, "");
  const headers: Record<string, string> = { authorization: `Bearer ${process.env.BOOKS_PLATFORM_KEY}` };
  if (opts.tenant) headers["x-books-tenant"] = opts.tenant;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
  });
  let body: BooksResponse["body"] = {};
  try {
    body = (await res.json()) as BooksResponse["body"];
  } catch {
    body = { ok: false, code: "not_json" };
  }
  return { status: res.status, body };
}
