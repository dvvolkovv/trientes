import { Dec } from "./money.js";

// Разбор банковских выписок (шаг 5, слайс KJ) — чистый, без базы. Два формата, которые
// отдаёт любой европейский банк: CAMT.053 (ISO 20022, XML) и MT940 (SWIFT, текст).
// Своей библиотеки XML у сервиса нет и ради одной выписки не нужно: CAMT — простой XML
// без смешанного содержимого, хватает разборщика на элементы, атрибуты и текст.

export type BankFormat = "CAMT053" | "MT940";

export type ParsedLine = {
  bookingDate: string;
  valueDate: string | null;
  /** Со знаком: приход плюсом, списание минусом. */
  amount: Dec;
  counterName: string | null;
  counterIban: string | null;
  remittance: string | null;
  endToEnd: string | null;
  bankRef: string | null;
};

export type ParsedStatement = {
  format: BankFormat;
  ref: string | null;
  iban: string | null;
  /** Номер счёта, если банк назвал его не IBAN (MT940 :25: BLZ/счёт). */
  account: string | null;
  unit: string;
  openingBalance: Dec | null;
  openingDate: string | null;
  closingBalance: Dec | null;
  closingDate: string | null;
  lines: ParsedLine[];
};

export type ParseFail = { code: string; detail?: string };

export const MAX_STATEMENT_LINES = 5000;

// ── Текст файла ────────────────────────────────────────────────────────────

/** Файл в строку: UTF-8, если он им является; иначе Windows-1252 (старые MT940). */
export function decodeStatement(buf: Uint8Array): string {
  let s: string;
  try { s = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { s = new TextDecoder("windows-1252").decode(buf); }
  return s.replace(/^\uFEFF/, "");
}

export function detectFormat(text: string): BankFormat | null {
  const head = text.slice(0, 4000);
  if (/<\s*([A-Za-z0-9_]+:)?BkToCstmrStmt\b/.test(head) || /camt\.053/.test(head)) return "CAMT053";
  if (/^\s*:20:/m.test(head) && /^:6[01][FMC]?:/m.test(text)) return "MT940";
  return null;
}

// ── Маленький XML ──────────────────────────────────────────────────────────

export type XNode = { name: string; attrs: Record<string, string>; kids: XNode[]; text: string };

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : "";
    }
    return ENT[e] ?? m;
  });
}
const local = (n: string) => n.slice(n.indexOf(":") + 1);

/** Элементы, атрибуты, текст; пространства имён отбрасываются (у CAMT они одни на файл). */
export function parseXml(src: string): XNode | null {
  const root: XNode = { name: "#root", attrs: {}, kids: [], text: "" };
  const stack: XNode[] = [root];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { stack[stack.length - 1].text += unescape(src.slice(i)); break; }
    if (lt > i) stack[stack.length - 1].text += unescape(src.slice(i, lt));
    if (src.startsWith("<!--", lt)) { const e = src.indexOf("-->", lt); if (e < 0) return null; i = e + 3; continue; }
    if (src.startsWith("<![CDATA[", lt)) { const e = src.indexOf("]]>", lt); if (e < 0) return null; stack[stack.length - 1].text += src.slice(lt + 9, e); i = e + 3; continue; }
    if (src.startsWith("<?", lt)) { const e = src.indexOf("?>", lt); if (e < 0) return null; i = e + 2; continue; }
    if (src.startsWith("<!", lt)) { const e = src.indexOf(">", lt); if (e < 0) return null; i = e + 1; continue; }
    const gt = src.indexOf(">", lt);
    if (gt < 0) return null;
    const tag = src.slice(lt + 1, gt);
    i = gt + 1;
    if (tag[0] === "/") {
      const n = local(tag.slice(1).trim());
      const top = stack.pop();
      if (!top || top === root || top.name !== n) return null;
      continue;
    }
    const self = tag.endsWith("/");
    const body = self ? tag.slice(0, -1) : tag;
    const m = /^([^\s/>]+)/.exec(body);
    if (!m) return null;
    const node: XNode = { name: local(m[1]), attrs: {}, kids: [], text: "" };
    for (const a of body.slice(m[1].length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      node.attrs[local(a[1])] = unescape(a[3] ?? a[4] ?? "");
    }
    stack[stack.length - 1].kids.push(node);
    if (!self) stack.push(node);
  }
  return stack.length === 1 ? root : null;
}

const kid = (n: XNode | undefined, name: string) => n?.kids.find((k) => k.name === name);
const kids = (n: XNode | undefined, name: string) => (n ? n.kids.filter((k) => k.name === name) : []);
/** Путь вида "Acct/Id/IBAN". */
function at(n: XNode | undefined, path: string): XNode | undefined {
  let cur = n;
  for (const p of path.split("/")) cur = kid(cur, p);
  return cur;
}
function txt(n: XNode | undefined, path: string): string | null {
  const v = at(n, path)?.text.trim();
  return v ? v : null;
}

// ── Общее ──────────────────────────────────────────────────────────────────

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
function isoDate(s: string | null): string | null {
  if (!s) return null;
  const m = ISO_DATE.exec(s.trim());
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}` ? null : `${m[1]}-${m[2]}-${m[3]}`;
}
function amountOf(s: string | null | undefined): Dec | null {
  const v = (s ?? "").trim().replace(",", ".");
  if (!/^\d{1,18}(\.\d{1,8})?$/.test(v)) return null;
  return new Dec(v);
}
export function normIban(s: string | null | undefined): string | null {
  const v = (s ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v) ? v : null;
}
const clean = (s: string | null | undefined, max: number) => {
  const v = (s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return v ? v.slice(0, max) : null;
};
const CCY = /^[A-Z]{3}$/;

// ── CAMT.053 ───────────────────────────────────────────────────────────────

function camtBalance(stmt: XNode, codes: string[]): { amount: Dec; date: string | null } | null {
  for (const code of codes) {
    for (const b of kids(stmt, "Bal")) {
      const c = txt(b, "Tp/CdOrPrtry/Cd") ?? txt(b, "Tp/CdOrPrtry/Prtry");
      if (c !== code) continue;
      const a = amountOf(txt(b, "Amt"));
      if (!a) continue;
      const neg = txt(b, "CdtDbtInd") === "DBIT";
      return { amount: neg ? a.neg() : a, date: isoDate(txt(b, "Dt/Dt") ?? txt(b, "Dt/DtTm")) };
    }
  }
  return null;
}

function partyName(p: XNode | undefined): string | null {
  return txt(p, "Nm") ?? txt(p, "Pty/Nm");
}

function camtLines(ntry: XNode, unit: string): ParsedLine[] | ParseFail {
  const status = txt(ntry, "Sts") ?? txt(ntry, "Sts/Cd");
  if (status && status !== "BOOK") return [];
  if (txt(ntry, "RvslInd") === "true") {
    // Сторно банка остаётся строкой: деньги двигались, знак уже несёт CdtDbtInd.
  }
  const ind = txt(ntry, "CdtDbtInd");
  if (ind !== "CRDT" && ind !== "DBIT") return { code: "bad_entry", detail: "CdtDbtInd" };
  const amtNode = kid(ntry, "Amt");
  const total = amountOf(amtNode?.text);
  if (!total) return { code: "bad_entry", detail: "Amt" };
  if ((amtNode?.attrs.Ccy ?? unit) !== unit) return { code: "mixed_currency" };
  const bookingDate = isoDate(txt(ntry, "BookgDt/Dt") ?? txt(ntry, "BookgDt/DtTm"));
  if (!bookingDate) return { code: "bad_entry", detail: "BookgDt" };
  const valueDate = isoDate(txt(ntry, "ValDt/Dt") ?? txt(ntry, "ValDt/DtTm"));
  const bankRef = clean(txt(ntry, "AcctSvcrRef"), 120);
  const info = clean(txt(ntry, "AddtlNtryInf"), 500);
  const credit = ind === "CRDT";
  const txs = kids(ntry, "NtryDtls").flatMap((d) => kids(d, "TxDtls"));
  const one = (tx: XNode | undefined, amount: Dec, i: number): ParsedLine => {
    const party = credit ? at(tx, "RltdPties/Dbtr") : at(tx, "RltdPties/Cdtr");
    const acct = credit ? at(tx, "RltdPties/DbtrAcct") : at(tx, "RltdPties/CdtrAcct");
    const ustrd = kids(kid(tx, "RmtInf"), "Ustrd").map((u) => u.text.trim()).filter(Boolean).join(" ");
    const strd = kids(kid(tx, "RmtInf"), "Strd").map((s) => txt(s, "CdtrRefInf/Ref")).filter(Boolean).join(" ");
    const e2e = txt(tx, "Refs/EndToEndId");
    return {
      bookingDate, valueDate, amount: credit ? amount : amount.neg(),
      counterName: clean(partyName(party), 140),
      counterIban: normIban(txt(acct, "Id/IBAN")),
      remittance: clean([ustrd, strd].filter(Boolean).join(" ") || (i === 0 ? info : null), 500),
      endToEnd: e2e && e2e !== "NOTPROVIDED" ? clean(e2e, 120) : null,
      bankRef: bankRef ? (txs.length > 1 ? `${bankRef}#${i + 1}` : bankRef) : clean(txt(tx, "Refs/AcctSvcrRef"), 120),
    };
  };
  if (txs.length <= 1) return [one(txs[0], total, 0)];
  // Пакет: у каждой операции своя сумма; без сумм у частей — одна строка пакета.
  const parts = txs.map((tx) => amountOf(txt(tx, "AmtDtls/TxAmt/Amt") ?? txt(tx, "Amt")));
  if (parts.some((p) => !p)) return [one(txs[0], total, 0)];
  const s = (parts as Dec[]).reduce((a: Dec, b: Dec) => a.plus(b), new Dec(0));
  if (!s.eq(total)) return [one(txs[0], total, 0)];
  return txs.map((tx, i) => one(tx, parts[i]!, i));
}

export function parseCamt053(text: string): ParsedStatement | ParseFail {
  const root = parseXml(text);
  if (!root) return { code: "xml_invalid" };
  const doc = root.kids.find((k) => k.name === "Document") ?? root;
  const bk = kid(doc, "BkToCstmrStmt");
  if (!bk) return { code: "not_camt053" };
  const stmts = kids(bk, "Stmt");
  if (!stmts.length) return { code: "no_statement" };
  let out: ParsedStatement | null = null;
  for (const st of stmts) {
    const iban = normIban(txt(st, "Acct/Id/IBAN"));
    const other = clean(txt(st, "Acct/Id/Othr/Id"), 60);
    const ccy = txt(st, "Acct/Ccy") ?? kid(kids(st, "Ntry")[0], "Amt")?.attrs.Ccy ?? kid(kids(st, "Bal")[0], "Amt")?.attrs.Ccy ?? null;
    if (!ccy || !CCY.test(ccy)) return { code: "currency_missing" };
    const lines: ParsedLine[] = [];
    for (const n of kids(st, "Ntry")) {
      const r = camtLines(n, ccy);
      if (!Array.isArray(r)) return r;
      lines.push(...r);
    }
    const open = camtBalance(st, ["OPBD", "PRCD"]);
    const close = camtBalance(st, ["CLBD"]);
    if (!out) {
      out = {
        format: "CAMT053", ref: clean(txt(st, "Id") ?? txt(st, "ElctrncSeqNb"), 60), iban, account: iban ? null : other, unit: ccy,
        openingBalance: open?.amount ?? null, openingDate: open?.date ?? null,
        closingBalance: close?.amount ?? null, closingDate: close?.date ?? null, lines,
      };
    } else {
      if (out.iban !== iban || out.unit !== ccy) return { code: "several_accounts" };
      out.lines.push(...lines);
      if (close) { out.closingBalance = close.amount; out.closingDate = close.date; }
    }
  }
  if (out!.lines.length > MAX_STATEMENT_LINES) return { code: "too_many_lines" };
  return out!;
}

// ── MT940 ──────────────────────────────────────────────────────────────────

function yymmdd(s: string): string | null {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(s);
  if (!m) return null;
  return isoDate(`20${m[1]}-${m[2]}-${m[3]}`);
}

/** :60F:C251230EUR1234,56 */
function mtBalance(v: string): { amount: Dec; date: string; unit: string } | null {
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)/.exec(v.trim());
  if (!m) return null;
  const date = yymmdd(m[2]);
  const a = amountOf(m[4]);
  if (!date || !a) return null;
  return { amount: m[1] === "D" ? a.neg() : a, date, unit: m[3] };
}

/** Поля :86: по-немецки «?20…?29 назначение, ?32/?33 имя, ?31 IBAN». Иначе — свободный текст. */
function mt86(v: string): { name: string | null; iban: string | null; text: string | null; e2e: string | null } {
  const flat = v.replace(/\r?\n/g, "");
  let name: string | null = null, iban: string | null = null, text: string;
  if (/\?\d{2}/.test(flat)) {
    const f = new Map<string, string>();
    for (const m of flat.matchAll(/\?(\d{2})([^?]*)/g)) f.set(m[1], (f.get(m[1]) ?? "") + m[2]);
    text = ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "60", "61", "62", "63"].map((k) => f.get(k) ?? "").join("");
    name = [f.get("32"), f.get("33")].filter(Boolean).join("") || null;
    iban = normIban(f.get("31"));
  } else text = v.replace(/\r?\n/g, " ");
  const e2e = /EREF\+\s*([^\s]+?)(?=(KREF|MREF|CRED|SVWZ|ABWA|ABWE|IBAN|BIC)\+|\s|$)/.exec(text)?.[1] ?? null;
  const svwz = /SVWZ\+(.*?)(?=(EREF|KREF|MREF|CRED|ABWA|ABWE|IBAN|BIC)\+|$)/.exec(text)?.[1];
  return { name: clean(name, 140), iban, text: clean(svwz ?? text, 500), e2e: e2e && e2e !== "NOTPROVIDED" ? clean(e2e, 120) : null };
}

export function parseMt940(text: string): ParsedStatement | ParseFail {
  // Поля начинаются с «:NN:» в начале строки; продолжение поля — следующие строки.
  const fields: { tag: string; value: string }[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.replace(/^\{[^}]*\}/, "");
    if (line.startsWith("-}") || line.trim() === "-") continue;
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) fields.push({ tag: m[1], value: m[2] });
    else if (fields.length && line.trim()) fields[fields.length - 1].value += "\n" + line;
  }
  if (!fields.length) return { code: "not_mt940" };
  let ref: string | null = null, acct: string | null = null, unit: string | null = null;
  let open: ReturnType<typeof mtBalance> = null, close: ReturnType<typeof mtBalance> = null;
  const lines: ParsedLine[] = [];
  for (let i = 0; i < fields.length; i++) {
    const { tag, value } = fields[i];
    if (tag === "20" && !ref) ref = clean(value, 60);
    else if (tag === "25") {
      const v = value.trim();
      if (acct && acct !== v) return { code: "several_accounts" };
      acct = v;
    } else if (tag === "60F" || tag === "60M") {
      const b = mtBalance(value);
      if (!b) return { code: "bad_balance", detail: tag };
      if (unit && unit !== b.unit) return { code: "mixed_currency" };
      unit = b.unit;
      if (!open) open = b;
    } else if (tag === "62F" || tag === "62M") {
      const b = mtBalance(value);
      if (!b) return { code: "bad_balance", detail: tag };
      close = b;
    } else if (tag === "61") {
      const [first, ...rest] = value.split("\n");
      const m = /^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?([\d,]+)([A-Z][A-Z0-9]{3})?(.*)$/.exec(first.trim());
      if (!m) return { code: "bad_entry", detail: first.slice(0, 40) };
      const valueDate = yymmdd(m[1]);
      if (!valueDate) return { code: "bad_entry", detail: "date" };
      let bookingDate = valueDate;
      if (m[2]) {
        // Дата проводки без года: год даты валютирования, с поправкой на переход года.
        let y = Number(valueDate.slice(0, 4));
        const vm = Number(valueDate.slice(5, 7)), bm = Number(m[2].slice(0, 2));
        if (bm === 12 && vm === 1) y--; else if (bm === 1 && vm === 12) y++;
        bookingDate = isoDate(`${y}-${m[2].slice(0, 2)}-${m[2].slice(2)}`) ?? valueDate;
      }
      const a = amountOf(m[5]);
      if (!a || a.isZero()) return { code: "bad_entry", detail: "amount" };
      const debit = m[3] === "D" || m[3] === "RC";
      const tail = m[7] ?? "";
      const bankRef = /\/\/([^\s/]+)/.exec(tail)?.[1] ?? null;
      const custRef = tail.split("//")[0].trim();
      const next = fields[i + 1]?.tag === "86" ? fields[i + 1].value : "";
      const info = next ? mt86(next) : { name: null, iban: null, text: null, e2e: null };
      lines.push({
        bookingDate, valueDate, amount: debit ? a.neg() : a,
        counterName: info.name, counterIban: info.iban,
        remittance: info.text ?? clean(rest.join(" "), 500),
        endToEnd: info.e2e ?? (custRef && custRef !== "NONREF" ? clean(custRef, 120) : null),
        bankRef: clean(bankRef, 120),
      });
    }
  }
  if (!unit) return { code: "currency_missing" };
  if (lines.length > MAX_STATEMENT_LINES) return { code: "too_many_lines" };
  const iban = normIban(acct);
  return {
    format: "MT940", ref, iban, account: iban ? null : clean(acct, 60), unit,
    openingBalance: open?.amount ?? null, openingDate: open?.date ?? null,
    closingBalance: close?.amount ?? null, closingDate: close?.date ?? null, lines,
  };
}

export function parseStatement(text: string, format?: BankFormat): ParsedStatement | ParseFail {
  const f = format ?? detectFormat(text);
  if (!f) return { code: "format_unknown" };
  return f === "CAMT053" ? parseCamt053(text) : parseMt940(text);
}
