// Коды мирового паспорта у позиции номенклатуры. Проверяется форма и контрольные
// цифры, а не существование в реестрах (их у сервиса нет).

export function luhnDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

/** `TRP-0000042-2` / `TRM-…`: регистр, пробелы и дефисы прощаем, контрольную цифру нет. */
export function normTrientesId(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  const m = /^TR([PM])(\d{2,12})$/.exec(s);
  if (!m) return null;
  const body = m[2].slice(0, -1);
  if (luhnDigit(body) !== Number(m[2].slice(-1))) return null;
  const n = Number(body);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return `TR${m[1]}-${String(n).padStart(7, "0")}-${luhnDigit(String(n).padStart(7, "0"))}`;
}

/** GTIN-8/12/13/14 с проверкой контрольной цифры; UPC-12 приводится к EAN-13. */
export function normGtin(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, "");
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(s)) return null;
  const body = s.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  if ((10 - (sum % 10)) % 10 !== Number(s.slice(-1))) return null;
  return s.length === 12 ? "0" + s : s;
}

export const TCC = /^[GSC]\d{2}\.\d{3}\.\d{3}$/;
export const CLASS8 = /^\d{8}$/;
export const HS6 = /^\d{6}$/;
