/**
 * Разбор CSV загружаемой номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Разборщика xlsx (zip + XML) в проекте нет, и зависимость ради одной двери не берём:
 * Excel и Numbers сохраняют CSV сами. Зато **разделитель определяется по содержимому**
 * (`,` `;` таб): русский Excel пишет точку с запятой, и файл, собранный в нём же, обязан
 * прочитаться — иначе «импорт по шаблону» работает только у того, у кого английская
 * локаль.
 *
 * Своя функция, а не чужой разборщик: правило видно тесту, а записывать CSV проект уже
 * умеет (`src/lib/reports/csv.ts`, слайс CL) — выгрузка и загрузка обязаны ходить одним
 * форматом.
 */

export const CSV_DELIMITERS = [",", ";", "\t"] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

export type CsvParse =
  | { ok: true; delimiter: CsvDelimiter; header: string[]; rows: string[][] }
  | { ok: false; reason: "empty" | "encoding" | "no_header" };

/**
 * Разделитель по первой строке, и только вне кавычек: в поле «Чай, зелёный» запятая не
 * разделитель, а часть названия. При равном счёте порядок списка решает спор — запятая
 * первой, потому что шаблон отдаём с ней.
 */
export function sniffDelimiter(firstLine: string): CsvDelimiter {
  let best: CsvDelimiter = ",";
  let bestCount = -1;
  for (const d of CSV_DELIMITERS) {
    let count = 0;
    let quoted = false;
    for (let i = 0; i < firstLine.length; i += 1) {
      const ch = firstLine[i];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === d) count += 1;
    }
    if (count > bestCount) {
      bestCount = count;
      best = d;
    }
  }
  return best;
}

/** Строки файла до разбора полей: перевод строки внутри кавычек строку не кончает. */
function splitLines(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      quoted = !quoted;
      cur += ch;
      continue;
    }
    if (!quoted && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out;
}

function splitFields(line: string, delimiter: CsvDelimiter): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        // Удвоенная кавычка внутри поля — сама кавычка (RFC 4180).
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else quoted = false;
      } else cur += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === delimiter) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

export function parseCsv(raw: string): CsvParse {
  // BOM снимаем: шаблон отдаём с ним (без BOM Excel ломает кириллицу — решение CL), и
  // круг обязан замыкаться.
  const text = raw.replace(/^﻿/, "");
  // Знак подмены означает, что файл не в UTF-8: читать его дальше — значит завести
  // паспорт с кракозябрами в названии, а чинить это потом вручную по всей номенклатуре.
  if (text.includes("�")) return { ok: false, reason: "encoding" };
  const lines = splitLines(text).filter((l) => l.trim() !== "");
  if (lines.length === 0) return { ok: false, reason: "empty" };
  const delimiter = sniffDelimiter(lines[0]);
  const header = splitFields(lines[0], delimiter);
  if (header.length < 2) return { ok: false, reason: "no_header" };
  const rows = lines.slice(1).map((l) => splitFields(l, delimiter));
  if (rows.length === 0) return { ok: false, reason: "empty" };
  return { ok: true, delimiter, header, rows };
}
