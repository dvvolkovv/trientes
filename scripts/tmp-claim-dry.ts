import { config } from "dotenv";
config();
import { mailboxConfig, readInbox } from "@/lib/claims/mailbox";
import { provedDomains, fromAddress } from "@/lib/claims/email-auth";
import { findTargets } from "@/lib/claims/inbound";
import { prisma } from "@/lib/prisma";

async function main() {
  const cfg = mailboxConfig();
  if (cfg === null) { console.log("НЕТ КЛЮЧЕЙ"); process.exit(1); }
  console.log(`ящик: ${cfg.user}@${cfg.host}:${cfg.port}, адрес на сайте ${cfg.address}, authserv-id ${cfg.authServer}`);
  const inbox = await readInbox(cfg);
  console.log(`непрочитанных к разбору: ${inbox.messages.length}`);
  for (const m of inbox.messages) {
    const proved = provedDomains(m.authResults, cfg.authServer, m.from);
    const targets = proved.length ? await findTargets(prisma, proved[0].domain) : [];
    console.log(
      `— uid ${m.uid} | ${fromAddress(m.from)} | ${(m.subject ?? "").slice(0, 40)} | доказано: ${
        proved.map((p) => `${p.domain}/${p.proof}`).join(",") || "ничего"
      } | наших объектов: ${targets.length}`,
    );
  }
  await inbox.done([]); // ничего не помечаем
  await prisma.$disconnect();
}
main();
