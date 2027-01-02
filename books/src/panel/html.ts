import { t, type PanelKey } from "./i18n.js";
import type { PanelLocale } from "./format.js";

// Разметка панели собирается строкой на сервере: страниц немного, а клиентская сборка
// ради таблиц была бы весом без пользы. Всё, что пришло из данных, проходит `esc`.

export function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Безопасная строка разметки: собирается только из `esc` и литералов кода. */
export type Html = { __html: string };
export const raw = (s: string): Html => ({ __html: s });
export function h(strings: TemplateStringsArray, ...vals: unknown[]): Html {
  let out = strings[0];
  vals.forEach((v, i) => {
    out += Array.isArray(v) ? v.map(part).join("") : part(v);
    out += strings[i + 1];
  });
  return raw(out);
}
function part(v: unknown): string {
  if (v && typeof v === "object" && "__html" in v) return (v as Html).__html;
  if (v === null || v === undefined || v === false) return "";
  return esc(v);
}

export type NavKey = "summary" | "journal" | "cash" | "invoices" | "bank" | "crypto" | "assets" | "stock" | "payroll" | "periods" | "country" | "taxcodes" | "accounts" | "tb" | "pnl" | "balance" | "cf" | "vat" | "exports" | "users" | "structure" | "activity" | "clients";
const NAV: readonly [NavKey, string, PanelKey][] = [
  ["clients", "clients", "nav_clients"],
  ["summary", "", "nav_summary"],
  ["journal", "journal", "nav_journal"],
  ["cash", "cash", "nav_cash"],
  ["invoices", "invoices", "nav_invoices"],
  ["bank", "bank", "nav_bank"],
  ["crypto", "crypto", "nav_crypto"],
  ["stock", "stock", "nav_stock"],
  ["payroll", "payroll", "nav_payroll"],
  ["assets", "assets", "nav_assets"],
  ["periods", "periods", "nav_periods"],
  ["structure", "structure", "nav_structure"],
  ["country", "country", "nav_country"],
  ["taxcodes", "tax-codes", "nav_tax_codes"],
  ["tb", "reports/trial-balance", "nav_tb"],
  ["pnl", "reports/pnl", "nav_pnl"],
  ["balance", "reports/balance", "nav_balance"],
  ["cf", "reports/cash-flow", "nav_cf"],
  ["vat", "reports/vat", "nav_vat"],
  ["accounts", "accounts", "nav_accounts"],
  ["exports", "exports", "nav_exports"],
  ["users", "users", "nav_users"],
  ["activity", "activity", "nav_activity"],
];

const CSS = `
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#111;color:#eee}
a{color:#f5a623}
header{border-bottom:1px solid #333;padding:12px 16px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between}
.brand{font-weight:700}
.who{color:#aaa;font-size:13px;min-width:0;overflow-wrap:anywhere}
nav{display:flex;flex-wrap:wrap;gap:6px;padding:10px 16px;border-bottom:1px solid #222}
nav a{display:inline-flex;align-items:center;min-height:40px;padding:0 12px;border:1px solid #333;border-radius:20px;text-decoration:none;color:#ddd;font-size:14px}
nav a[aria-current=page]{border-color:#f5a623;color:#f5a623}
main{max-width:1100px;margin:0 auto;padding:16px}
h1{font-size:22px;margin:4px 0 12px}
h2{font-size:17px;margin:24px 0 8px}
.muted{color:#999;font-size:13px}
.mono{font-family:ui-monospace,Menlo,monospace;font-size:13px;overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px}
.tile{border:1px solid #333;border-radius:12px;padding:12px;min-width:0}
.tile .v{font:600 20px ui-monospace,Menlo,monospace;overflow-wrap:anywhere}
.scroll{overflow-x:auto;border:1px solid #2a2a2a;border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:7px 10px;border-bottom:1px solid #222;text-align:left;vertical-align:top}
th{color:#aaa;font-weight:500;white-space:nowrap}
td.n,th.n{text-align:right;font-family:ui-monospace,Menlo,monospace;white-space:nowrap}
tr.group td{color:#aaa}
tr.total td{font-weight:700;border-top:1px solid #444}
form.f{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin:8px 0 14px}
label{display:flex;flex-direction:column;font-size:13px;color:#aaa;gap:4px}
input,select,textarea{font:16px system-ui;padding:8px;border-radius:8px;border:1px solid #444;background:#1b1b1b;color:#eee}
input[type=file]{max-width:100%;min-width:0;box-sizing:border-box}
label{min-width:0;max-width:100%}
button,.btn{font:600 15px system-ui;min-height:44px;padding:0 16px;border-radius:10px;border:1px solid #f5a623;background:#f5a623;color:#111;cursor:pointer;display:inline-flex;align-items:center;text-decoration:none}
.btn.ghost,button.ghost{background:transparent;color:#ddd;border-color:#444}
.ok{color:#5fd38d}.bad{color:#ff6b6b}
.card{border:1px solid #333;border-radius:12px;padding:14px;margin:10px 0}
.msg{border-radius:10px;padding:10px 12px;margin:10px 0}.msg.ok{border:1px solid #2f6b47}.msg.bad{border:1px solid #7a3434}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}form.inline{display:inline}button.small{min-height:36px;padding:0 10px;font-size:13px}label.check{flex-direction:row;align-items:center;min-height:44px}details summary{cursor:pointer;min-height:44px;display:flex;align-items:center}textarea{width:100%}
fieldset{min-width:0;margin:8px 0;width:100%}legend{color:#aaa;font-size:13px;padding:0 6px}button.danger{background:transparent;color:#ff6b6b;border-color:#7a3434}
dl.z{display:grid;grid-template-columns:minmax(min(9em,40%),1fr) minmax(0,auto);gap:6px 16px;margin:0}dl.z dt{color:#aaa;min-width:0;overflow-wrap:anywhere}dl.z dd{margin:0;min-width:0;overflow-wrap:anywhere;text-align:right;font-family:ui-monospace,Menlo,monospace}
@media print{header,nav,form,.noprint{display:none}body{background:#fff;color:#000}.card,.scroll{border-color:#999}}
`;

export type PageCtx = { base: string; locale: PanelLocale; tenantName?: string; userName?: string; role?: "VIEW" | "EDIT"; advisor?: boolean };

export function page(ctx: PageCtx, title: string, body: Html, active?: NavKey): string {
  const L = ctx.locale;
  const p = (sub: string) => `${ctx.base}/panel/${sub}`;
  const nav = ctx.userName
    ? h`<nav>${NAV.filter(([k]) => k !== "clients" || ctx.advisor).map(([k, sub, label]) => h`<a href="${p(sub)}"${active === k ? raw(' aria-current="page"') : ""}>${t(L, label)}</a>`)}</nav>`
    : raw("");
  const head = ctx.userName
    ? h`<header><div><div class="brand">${t(L, "brand")} · ${ctx.tenantName}</div>
<div class="who">${t(L, "signed_in_as", { name: ctx.userName })} · ${t(L, ctx.role === "EDIT" ? "role_EDIT" : "role_VIEW")}</div></div>
<form method="post" action="${p("logout")}"><button class="ghost" type="submit">${t(L, "logout")}</button></form></header>`
    : h`<header><div class="brand">${t(L, "brand")}</div></header>`;
  return `<!doctype html><html lang="${esc(L)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)} · Trientes Books</title><style>${CSS}</style></head>
<body>${head.__html}${nav.__html}<main><h1>${esc(title)}</h1>${body.__html}</main></body></html>`;
}
