/**
 * Один markdown → один PDF через Chromium (pandoc и libreoffice на машине нет).
 * Отличие от версии выгрузки 29.11: поддержаны блоки кода (```), иначе примеры JSON
 * и JS уехали бы в абзацы и исказились.
 *   node md2pdf.mjs <in.md> <out.pdf> "<подпись в колонтитуле>"
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";

const [inFile, outFile, caption = ""] = process.argv.slice(2);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

function render(md) {
  const out = [];
  const lines = md.split("\n");
  let i = 0, inList = false;
  const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      closeList();
      i++;
      const buf = [];
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      out.push(`<pre>${esc(buf.join("\n"))}</pre>`);
      continue;
    }
    if (/^\|/.test(line) && /^\|[\s:|-]+\|$/.test(lines[i + 1] ?? "")) {
      closeList();
      const cells = (row) =>
        // Экранированный `\|` — часть значения, а не граница ячейки: без этого
        // «GOODS \| DIGITAL» разъезжалось на лишние колонки (поймано глазом на снимке).
        row
          .replace(/\\\|/g, "\u0000")
          .split("|")
          .slice(1, -1)
          .map((c) => c.replace(/\u0000/g, "|").trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) {
        rows.push(cells(lines[i]));
        i++;
      }
      out.push("<table><thead><tr>" + head.map((h) => `<th>${inline(h)}</th>`).join("") + "</tr></thead><tbody>");
      for (const r of rows) out.push("<tr>" + r.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>");
      out.push("</tbody></table>");
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { closeList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^---+$/.test(line)) { closeList(); out.push("<hr>"); i++; continue; }
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (li) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${inline(li[1])}</li>`); i++; continue; }
    const oli = /^\d+\.\s+(.*)$/.exec(line);
    if (oli) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${inline(oli[1])}</li>`); i++; continue; }
    if (!line.trim()) { closeList(); i++; continue; }
    if (inList && out.length && out[out.length - 1].startsWith("<li>")) {
      out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, " " + inline(line.trim()) + "</li>");
      i++; continue;
    }
    closeList();
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^[#|`\-*\d]/.test(lines[i])) { buf.push(lines[i]); i++; }
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  closeList();
  return out.join("\n");
}

const html = `<!doctype html><meta charset="utf-8"><style>
body{font:10.5pt/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111;margin:0;padding:0 6mm}
h1{font-size:19pt;margin:0 0 6pt;border-bottom:2px solid #e35205;padding-bottom:4pt}
h2{font-size:14pt;margin:16pt 0 4pt;color:#b03d00;page-break-after:avoid}
h3{font-size:11.5pt;margin:10pt 0 3pt;page-break-after:avoid}
p{margin:4pt 0}
ul{margin:4pt 0 4pt 16pt;padding:0}
li{margin:2pt 0}
table{border-collapse:collapse;width:100%;margin:6pt 0;font-size:9pt;page-break-inside:avoid}
th,td{border:1px solid #ccc;padding:3pt 5pt;text-align:left;vertical-align:top}
th{background:#f3f3f3}
code{background:#f1f1f1;padding:0 2px;border-radius:2px;font-size:8.8pt}
pre{background:#f7f7f7;border:1px solid #e3e3e3;border-radius:3px;padding:5pt 7pt;font-size:8.3pt;
    line-height:1.4;white-space:pre-wrap;word-break:break-word;page-break-inside:avoid;margin:5pt 0}
hr{border:0;border-top:1px solid #ddd;margin:10pt 0}
a{color:#b03d00;text-decoration:none}
</style>${render(readFileSync(inFile, "utf8"))}`;

writeFileSync("/tmp/md2pdf.html", html);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("file:///tmp/md2pdf.html", { waitUntil: "load" });
await page.pdf({
  path: outFile,
  format: "A4", printBackground: true,
  margin: { top: "14mm", bottom: "14mm", left: "10mm", right: "10mm" },
  displayHeaderFooter: true,
  headerTemplate: `<div style="font-size:7pt;color:#888;width:100%;text-align:center">${caption}</div>`,
  footerTemplate: '<div style="font-size:7pt;color:#888;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
});
await browser.close();
console.log("pdf:", outFile);
