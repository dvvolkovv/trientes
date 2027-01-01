import { loadServiceEnv } from "./env.js";
loadServiceEnv();
const { buildApp } = await import("./app.js");
const { makeDb } = await import("./db.js");

const port = Number(process.env.PORT ?? 3300);
const db = makeDb();
// Вход к клиенту через источник (слайс LB): BOOKS_SOURCE_ENTRY_<ИСТОЧНИК>=https://…/{externalId}?lang={locale}
const sourceEntry = Object.fromEntries(
  Object.entries(process.env)
    .filter(([k, v]) => k.startsWith("BOOKS_SOURCE_ENTRY_") && v && /^https:\/\//.test(v))
    .map(([k, v]) => [k.slice("BOOKS_SOURCE_ENTRY_".length).toLowerCase(), v!]),
);
const app = buildApp({ db, adminKey: process.env.BOOKS_ADMIN_KEY, publicBase: process.env.BOOKS_PUBLIC_BASE ?? "/books", sourceEntry });
// Только на localhost: наружу смотрит nginx.
await app.listen({ host: "127.0.0.1", port });
console.log(`[books] listening on 127.0.0.1:${port}`);

// Сверка кошельков с цепью по расписанию (слайс KL): раз в час берём кошельки, сверенные
// раньше шести часов назад. Узлы читаются по очереди; два прогона разом не идут.
if (process.env.BOOKS_CHAIN_SWEEP !== "off") {
  const { runChainSweep } = await import("./chain/reconcile.js");
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runChainSweep(db, { pauseMs: 300 });
      if (r.due || r.pruned) console.log(`[books] chain sweep: ${JSON.stringify(r)}`);
    } catch (e) {
      console.error("[books] chain sweep failed", e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  setTimeout(tick, 2 * 60_000);
  setInterval(tick, 60 * 60_000);
}

// Амортизация по расписанию (слайс KY): раз в час — прошлый месяц у тех, кто включил.
if (process.env.BOOKS_DEP_SWEEP !== "off") {
  const { runAutoDepreciationSweep } = await import("./core/fixed-assets.js");
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runAutoDepreciationSweep(db);
      if (r.posted || r.skippedClosed || r.failed) console.log(`[books] depreciation sweep: ${JSON.stringify(r)}`);
    } catch (e) {
      console.error("[books] depreciation sweep failed", e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  setTimeout(tick, 3 * 60_000);
  setInterval(tick, 60 * 60_000);
}
