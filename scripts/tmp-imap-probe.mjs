import { readFileSync } from "node:fs";
import { ImapFlow } from "imapflow";
const raw = readFileSync("/tmp/mail", "utf8");
const pass = (/"listing"\s*:\s*"([^"]+)"/.exec(raw) ?? [])[1];
const client = new ImapFlow({ host: "mail.selyanska.eu", port: 993, secure: true,
  auth: { user: "listing@trientes.org", pass }, logger: false });
await client.connect();
const msg = [
  "From: Probe <probe@example.org>",
  "To: listing@trientes.org",
  "Subject: claim sweep probe 20261202",
  `Message-ID: <probe-20261202-${Date.now()}@example.org>`,
  `Date: ${new Date().toUTCString()}`,
  "MIME-Version: 1.0",
  'Content-Type: text/plain; charset="utf-8"',
  "",
  "Пробное письмо: проверяем, что прогон воркера читает ящик. Доказательства домена нет.",
  "",
].join("\r\n");
const r = await client.append("INBOX", Buffer.from(msg, "utf8"), ["\\Recent"]);
console.log("письмо положено, uid", r?.uid ?? "?");
await client.logout().catch(() => {});
