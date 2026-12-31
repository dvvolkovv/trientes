// Единица суммы: фиат (ISO 4217) или монета организации. Фиатные коды и знаки после
// запятой берём у платформы (Intl), своей таблицы не держим; монету заводит организация.

let FIAT: Set<string> | null = null;
function fiatSet(): Set<string> {
  if (!FIAT) FIAT = new Set(Intl.supportedValuesOf("currency"));
  return FIAT;
}

export function isFiat(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && fiatSet().has(code);
}

export function fiatDecimals(code: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
    .maximumFractionDigits ?? 2;
}

/** Код монеты: `BTC`, `USDT.ETH` — тикер и, если нужно, сеть через точку. */
export const CRYPTO_CODE = /^[A-Z0-9]{2,12}(\.[A-Z0-9]{2,12})?$/;

export type UnitInfo = { code: string; kind: "FIAT" | "CRYPTO"; decimals: number };

/**
 * Единица по коду: сперва монета организации, потом фиат. Монету с кодом фиатной
 * валюты завести нельзя (`assetCodeFree`), поэтому порядок неоднозначности не даёт.
 */
export function resolveUnit(code: string, assets: Map<string, { decimals: number }>): UnitInfo | null {
  const a = assets.get(code);
  if (a) return { code, kind: "CRYPTO", decimals: a.decimals };
  if (isFiat(code)) return { code, kind: "FIAT", decimals: fiatDecimals(code) };
  return null;
}

export function assetCodeFree(code: string): boolean {
  return CRYPTO_CODE.test(code) && !isFiat(code);
}
