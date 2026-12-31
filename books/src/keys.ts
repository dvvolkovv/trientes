import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// Ключ: tb_<p|t>_<43 знака base64url>. Буква говорит область, а не права:
// права решает строка в базе.
export type KeyKind = "p" | "t";

export function newKey(kind: KeyKind): { key: string; prefix: string; hash: string } {
  const key = `tb_${kind}_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 12), hash: hashKey(key) };
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

const KEY_RE = /^tb_[pt]_[A-Za-z0-9_-]{43}$/;

/** Ключ из заголовка `Authorization: Bearer …`; негодная форма — null. */
export function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)$/.exec(header.trim());
  if (!m || !KEY_RE.test(m[1])) return null;
  return m[1];
}

/** Сравнение ключа администратора без утечки по времени. */
export function adminKeyOk(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 32) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
