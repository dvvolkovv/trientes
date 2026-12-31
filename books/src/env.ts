import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Файл .env сервиса СИЛЬНЕЕ окружения процесса. pm2 передаёт дочерним процессам
// своё окружение, а в нём адрес базы сайта: 31.12 сервис так и стартовал с
// DATABASE_URL основной базы. Поэтому .env читается с перезаписью, а адрес базы
// проверяется: сервис учёта работает только со своей базой.
export function loadServiceEnv(path = fileURLToPath(new URL("../.env", import.meta.url))) {
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}

export function assertOwnDatabase(url: string | undefined): string {
  if (!url || !/\/trientes_books(_test)?(\?|$)/.test(url)) {
    throw new Error("[books] DATABASE_URL must point at the trientes_books database");
  }
  return url;
}
