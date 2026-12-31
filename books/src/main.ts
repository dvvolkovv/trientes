import { loadServiceEnv } from "./env.js";
loadServiceEnv();
const { buildApp } = await import("./app.js");
const { makeDb } = await import("./db.js");

const port = Number(process.env.PORT ?? 3300);
const app = buildApp({ db: makeDb(), adminKey: process.env.BOOKS_ADMIN_KEY, publicBase: process.env.BOOKS_PUBLIC_BASE ?? "/books" });
// Только на localhost: наружу смотрит nginx.
await app.listen({ host: "127.0.0.1", port });
console.log(`[books] listening on 127.0.0.1:${port}`);
