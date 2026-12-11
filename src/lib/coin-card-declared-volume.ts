/**
 * Суточный объём торгов, заявленный оператором нашего обмена — по валютам.
 *
 * Почему это заявление, а не факт. Своё чтение (слайс CX, починка DP) берёт
 * объём из ряда свечей службы заявок, то есть видит **сделки через книги** —
 * а книг у службы три (`TAL/USDT`, `TAL/USDC`, `TRI/USDT`), и обмены идут
 * через цепь мимо них. Сама сеть объёма не публикует: список методов `SwapApi`
 * в метаданных рантайма (проверено живым чтением 11.12.2026) — `quote`,
 * `pairs`, `book`, `max_amount`, `coins`, `tickers`, `route`, `coin_states`,
 * `max_transit`, `home`, — объёма среди них нет; сводной ручки у службы заявок
 * тоже нет (задание у dex-03 с 05.12.2026). Значит наше число — нижняя
 * граница, и настоящий объём называет тот, кто видит обмен изнутри.
 *
 * **Почему валютами, а не в монете.** Оператор считает оборот в том, чем
 * расплачивались: 485 778 521,58 EUR, 75 828 124,91 USDC, 22 324 187,25 USDT
 * (решение владельца 11.12.2026 — прежняя запись слайса FQ в талерах была
 * прочтением того же числа как монет, и она неверна). Отсюда правила, которые
 * держит этот модуль:
 *
 * 1. **Суммы разных валют не складываются и не пересчитываются.** Ни в один
 *    итог, ни в доллары, ни в валюту страницы: наш курс обещал бы сумму,
 *    которой никто не наблюдал (то же решение в чеке CK, отчётности CL,
 *    страновых условиях EI и ценнике BC). На экране — столько строк, сколько
 *    назвал оператор, и ни одной строки «всего».
 * 2. **Порядок строк — порядок оператора.** Переставить их по величине значило
 *    бы выбрать за него главную валюту оборота.
 * 3. **Две суммы в одной валюте заявлением не являются** — это спор двух чисел
 *    об одном (правило CV «один факт — одно место»).
 * 4. **Число без штампа заявлением не является:** о нём неизвестно, когда его
 *    назвали, а объём за сутки без «когда» не значит ничего.
 * 5. **Заявление не затирает наше чтение, а стоит рядом с ним:** спрятать свой
 *    факт за чужим словом нельзя (прецедент слайса S — рендер предпочитает
 *    факт и показывает заявление рядом).
 */

/** Сторож от опечатки в диктовке: суточный объём больше этого — промах пальца. */
export const DECLARED_VOLUME_MAX = 1e15;
/** Сторож от промаха в вызове: валют в заявлении оператора единицы, а не десятки. */
export const DECLARED_VOLUME_MAX_LEGS = 6;

/** Одна валютная строка заявления: «485 778 521,58 EUR». */
export type DeclaredLeg = { currency: string; amount: number };
export type DeclaredVolume = { legs: DeclaredLeg[]; at: Date };

export type DeclaredLegReason =
  | "empty"
  | "no_currency"
  | "not_a_number"
  | "not_positive"
  | "too_large";

export type DeclaredLegParse =
  | {
      ok: true;
      /** Код валюты заглавными: EUR, USDC, USDT. */
      currency: string;
      /** Число для показа и проверок. */
      amount: number;
      /**
       * Нормализованная десятичная запись — её и пишем в базу. Через `number`
       * писать нельзя: 485778521.58 в двоичной дроби это 485778521.57999998
       * (поймано живой записью 11.12.2026). Цент значения не имеет, а кривое
       * число в базе читается как наша ошибка счёта.
       */
      text: string;
    }
  | { ok: false; reason: DeclaredLegReason };

/** Код валюты принимаем только таким, каким его можно показать покупателю. */
const CURRENCY_RE = /^[A-Z][A-Z0-9]{1,9}$/;

/**
 * Разбор одной строки, названной человеком. Принимаем обе записи дробной части
 * (запятую и точку — диктуют «запятая пятьдесят восемь»), разделители тысяч
 * пробелами и валюту в конце: «485 778 521,58 EUR» набирается ровно так, как
 * произносится. Слипшуюся запись («485778521,58EUR») тоже разбираем — отказ на
 * ней был бы отказом на ровном месте.
 */
export function parseDeclaredLeg(raw: string): DeclaredLegParse {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "empty" };

  let amountRaw = "";
  let code = "";
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) {
    code = parts[parts.length - 1];
    amountRaw = parts.slice(0, -1).join(" ");
  } else {
    const glued = trimmed.match(/^([\d.,'_]+)([A-Za-z][A-Za-z0-9]{1,9})$/);
    if (!glued) return { ok: false, reason: "no_currency" };
    amountRaw = glued[1];
    code = glued[2];
  }

  const currency = code.toUpperCase();
  if (!CURRENCY_RE.test(currency)) return { ok: false, reason: "no_currency" };

  const cleaned = amountRaw.replace(/[\s  _']/g, "").replace(",", ".");
  if (!cleaned) return { ok: false, reason: "empty" };
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ok: false, reason: "not_a_number" };
  const amount = Number(cleaned);
  if (!Number.isFinite(amount)) return { ok: false, reason: "not_a_number" };
  if (amount <= 0) return { ok: false, reason: "not_positive" };
  if (amount > DECLARED_VOLUME_MAX) return { ok: false, reason: "too_large" };

  // Ведущие нули и хвост дробной части убираем, саму запись не пересчитываем.
  const [whole, frac = ""] = cleaned.split(".");
  const tail = frac.replace(/0+$/, "");
  const text = `${whole.replace(/^0+(?=\d)/, "")}${tail ? `.${tail}` : ""}`;
  return { ok: true, currency, amount, text };
}

export type DeclaredLegsParse =
  | { ok: true; legs: { currency: string; amount: number; text: string }[] }
  | {
      ok: false;
      reason: DeclaredLegReason | "currency_dup" | "too_many";
      /** Место негодной строки в списке — иначе непонятно, какую править. */
      at: number;
    };

/** Разбор всего заявления: список строк в том порядке, в каком их назвали. */
export function parseDeclaredLegs(raws: string[]): DeclaredLegsParse {
  if (raws.length === 0) return { ok: false, reason: "empty", at: 0 };
  if (raws.length > DECLARED_VOLUME_MAX_LEGS) return { ok: false, reason: "too_many", at: 0 };
  const legs: { currency: string; amount: number; text: string }[] = [];
  for (let i = 0; i < raws.length; i += 1) {
    const parsed = parseDeclaredLeg(raws[i]);
    if (!parsed.ok) return { ok: false, reason: parsed.reason, at: i };
    if (legs.some((l) => l.currency === parsed.currency)) {
      return { ok: false, reason: "currency_dup", at: i };
    }
    legs.push({ currency: parsed.currency, amount: parsed.amount, text: parsed.text });
  }
  return { ok: true, legs };
}

/**
 * Вид для рендера. Негодная запись читается как **отсутствие целиком**, а не
 * как часть правды: выбросить одну валюту молча значило бы сказать «в ней
 * торгов не было» (правило BK о молчаливом обрезании).
 */
export function declaredVolumeView(
  raw: unknown,
  at: Date | string | null | undefined,
): DeclaredVolume | null {
  if (raw == null || at == null) return null;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const stamp = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(stamp.getTime())) return null;

  const legs: DeclaredLeg[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const { currency, amount } = entry as { currency?: unknown; amount?: unknown };
    if (typeof currency !== "string" || !CURRENCY_RE.test(currency.toUpperCase())) return null;
    const value =
      typeof amount === "number"
        ? amount
        : typeof amount === "string"
          ? Number(amount)
          : Number.NaN;
    if (!Number.isFinite(value) || value <= 0) return null;
    if (legs.some((l) => l.currency === currency.toUpperCase())) return null;
    legs.push({ currency: currency.toUpperCase(), amount: value });
  }
  return { legs, at: stamp };
}

/**
 * Провайдер ликвидности, который обменивает эти средства. Показывается там же,
 * где числа: оборот делает он, и назвать его — честнее, чем молчать о том, чья
 * это работа (решение владельца 11.12.2026).
 *
 * Логотип принимаем **только наш файл** (`/uploads/…`): чужой адрес исчезнет в
 * день, когда его уберут, и унесёт с собой строку (правило BY `isOwnMedia`).
 * Ссылка — только `https` и парсером адресов, а не началом строки (правило CP).
 */
export type DeclaredProvider = { name: string; logoUrl: string | null; url: string | null };

export type DeclaredProviderParse =
  | { ok: true; provider: DeclaredProvider }
  | { ok: false; reason: "name_required" | "name_too_long" | "logo_not_ours" | "url_invalid" };

const PROVIDER_NAME_MAX = 60;

export function parseDeclaredProvider(input: {
  name: string;
  logoUrl?: string | null;
  url?: string | null;
}): DeclaredProviderParse {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, reason: "name_required" };
  if (name.length > PROVIDER_NAME_MAX) return { ok: false, reason: "name_too_long" };

  const logoRaw = (input.logoUrl ?? "").trim();
  if (logoRaw && !logoRaw.startsWith("/uploads/")) return { ok: false, reason: "logo_not_ours" };

  const urlRaw = (input.url ?? "").trim();
  let url: string | null = null;
  if (urlRaw) {
    try {
      const parsed = new URL(urlRaw);
      if (parsed.protocol !== "https:") return { ok: false, reason: "url_invalid" };
      url = parsed.toString();
    } catch {
      return { ok: false, reason: "url_invalid" };
    }
  }
  return { ok: true, provider: { name, logoUrl: logoRaw || null, url } };
}

/** Вид провайдера для рендера: негодная запись читается как отсутствие. */
export function declaredProviderView(raw: unknown): DeclaredProvider | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { name, logoUrl, url } = raw as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim()) return null;
  const parsed = parseDeclaredProvider({
    name,
    logoUrl: typeof logoUrl === "string" ? logoUrl : null,
    url: typeof url === "string" ? url : null,
  });
  return parsed.ok ? parsed.provider : null;
}
