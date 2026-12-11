/**
 * Счёт службы оплаты глазами сайта (слайс FU): единственный запрос
 * `GET https://pay.trientes.com/pay/<inv_…>`. Ни ключей, ни секретов у нас нет.
 *
 * Читатель — свой, а не продолжение `pay-link/service.ts`: там читается **ссылка
 * магазина** и её ответ («принимает ли»), здесь — **счёт** и его состояние. Общее у
 * них — транспорт, и он взят импортом (`readCapped`): вторая копия чтения с потолком
 * разошлась бы с первой (болезнь AU).
 *
 * Разбор строгий, как у ссылки: поле не той формы делает ответ не ответом, а не поводом
 * догадаться. Суммы берутся **строками** — в числа их переводить нельзя, сравнение идёт
 * в масштабе (`sameAmount`).
 */
import { PAY_LINK_API, readCapped } from "@/lib/pay-link/service";
import { INVOICE_ID, type InvoiceFacts } from "@/lib/shop-orders/rules";

/** Обычный запрос о счёте: его ждёт человек на странице заказа. */
export const INVOICE_TIMEOUT_MS = 6_000;
/** Долгий опрос: служба держит ответ до 25 секунд, нам нужен запас на дорогу. */
export const INVOICE_WAIT_S = 25;
export const INVOICE_WAIT_TIMEOUT_MS = 30_000;
/** Ответ о счёте — описание одной сделки, а не выгрузка. */
export const INVOICE_MAX_BYTES = 64 * 1024;

export type InvoiceOutcome =
  /** Служба ответила и ответ разобран. */
  | { kind: "ok"; facts: InvoiceFacts }
  /** 404 — счёта у службы нет. Прежний статус заказа это не меняет. */
  | { kind: "missing" }
  /** Нет ответа, не та форма, 5xx, 429. «Позже», и прежние числа не стираем (AB). */
  | { kind: "later" };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Сумма как её сказала служба. Принимаем строку и число (у свечей обмена числа), но
 * **наружу отдаём строку**: разбор в число потерял бы точность ровно там, где мы потом
 * сравниваем суммы (живой случай FQ: `485778521.58` в double становится `…57999998`).
 */
function money(raw: unknown): string | null {
  if (typeof raw === "string") return raw.trim() === "" ? null : raw.trim();
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  return null;
}

function moment(raw: unknown): Date | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const d = new Date(raw > 1e12 ? raw : raw * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "string" && raw !== "") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Разбор ответа о счёте. `null` — ответ не той формы.
 *
 * Номер ссылки читается из `link.id`, и **только оттуда**: это единственное место, где
 * служба говорит, чьему магазину принадлежит счёт. Нет его — сверять нечем, и такой
 * ответ мы не принимаем вовсе.
 */
export function parseInvoicePayload(raw: unknown): InvoiceFacts | null {
  if (!isObj(raw)) return null;
  const invoice = raw.invoice ?? raw.id;
  if (typeof invoice !== "string" || !INVOICE_ID.test(invoice)) return null;
  const status = raw.status;
  if (typeof status !== "string" || status === "") return null;

  const link = isObj(raw.link) ? raw.link : null;
  const linkId = link && typeof link.id === "string" ? link.id : null;

  const coin = isObj(raw.coin) ? raw.coin : null;
  const coinSymbol =
    typeof raw.coin_symbol === "string"
      ? raw.coin_symbol
      : coin && typeof coin.symbol === "string"
        ? coin.symbol
        : null;

  const version = typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : null;

  return {
    invoice,
    linkId,
    status,
    amountUsd: money(raw.amount_usd),
    amount: money(raw.amount),
    fiatAmount: money(raw.fiat_amount),
    fiatCurrency: typeof raw.fiat_currency === "string" && raw.fiat_currency !== "" ? raw.fiat_currency : null,
    coinSymbol,
    version,
    expiresAt: moment(raw.expires_at),
  };
}

/**
 * Спросить службу о счёте. По редиректам не идём (`redirect: "manual"`): 30x с нашего
 * постоянного хоста означал бы, что отвечает не та служба (правило `fetchPayLink`).
 *
 * `wait` включает долгий опрос службы (`?wait=25&version=N`) — им пользуется страница
 * заказа, пока человек смотрит на неё; прогон воркера спрашивает обычным запросом.
 */
export async function fetchInvoice(
  invoice: string,
  opts: { wait?: boolean; version?: number | null; fetchImpl?: typeof fetch } = {},
): Promise<InvoiceOutcome> {
  if (!INVOICE_ID.test(invoice)) return { kind: "later" };
  const call = opts.fetchImpl ?? fetch;
  const query =
    opts.wait === true
      ? `?wait=${INVOICE_WAIT_S}${typeof opts.version === "number" ? `&version=${opts.version}` : ""}`
      : "";
  let res: Response;
  try {
    res = await call(`${PAY_LINK_API}/pay/${invoice}${query}`, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(opts.wait === true ? INVOICE_WAIT_TIMEOUT_MS : INVOICE_TIMEOUT_MS),
    });
  } catch {
    return { kind: "later" };
  }
  if (res.status === 404) return { kind: "missing" };
  if (!res.ok) return { kind: "later" };
  const text = await readCapped(res, INVOICE_MAX_BYTES).catch(() => null);
  if (text === null) return { kind: "later" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "later" };
  }
  const facts = parseInvoicePayload(raw);
  if (!facts) return { kind: "later" };
  // Служба отдала счёт под другим номером — это не ответ о нашем счёте.
  if (facts.invoice !== invoice) return { kind: "later" };
  return { kind: "ok", facts };
}
