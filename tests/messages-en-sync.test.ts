/**
 * Перевод не отстал от правки английского оригинала (починка IK).
 *
 * Изменил строку в `messages/en.json` — её переводы в двенадцати языках теперь
 * с прежней редакции, и до сих пор этого не ловило ничто (находки BQ, IC, GV).
 * Снимок `scripts/i18n/en.synced.json` хранит отпечаток английского, с которого
 * переведены все локали; разошёлся — нужен `npm run i18n` (он освежит ключ сам),
 * а у ICU-строки — правка руками и `--mark-synced <ключ>`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { enHash, flattenTree, isIcu, isStale, readSync } from "../scripts/i18n/en-sync";

const flat: [string, string][] = [];
flattenTree(JSON.parse(readFileSync(path.join(process.cwd(), "messages", "en.json"), "utf8")), "", flat);
const sync = readSync();

describe("переводы сняты с нынешнего английского", () => {
  it("у каждого ключа есть отпечаток, и он совпадает с английским", () => {
    const missing = flat.filter(([k]) => sync[k] === undefined).map(([k]) => k);
    const stale = flat.filter(([k, v]) => isStale(k, v, sync)).map(([k, v]) => (isIcu(v) ? `${k} (ICU — руками и --mark-synced)` : k));
    expect(missing, "новые ключи без прогона переводов — npm run i18n").toEqual([]);
    expect(stale, "английский изменён, переводы с прежней редакции — npm run i18n").toEqual([]);
  });

  it("сторож сторожа: правка английского видна как отставание", () => {
    const [k, v] = flat[0]!;
    const map = { [k]: enHash(v) };
    expect(isStale(k, v, map)).toBe(false);
    expect(isStale(k, `${v} (edited)`, map)).toBe(true);
    expect(isStale("no.such.key", v, map)).toBe(false);
    expect(isIcu("{count, plural, one {# day} other {# days}}")).toBe(true);
    expect(isIcu("Hello {name}")).toBe(false);
  });
});
