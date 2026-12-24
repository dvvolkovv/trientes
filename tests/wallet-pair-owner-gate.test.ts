/**
 * Граница С-1: приёмник кошелька **не применяет** привязку.
 *
 * Дыра, найденная координатором DEX 22.12.2026: у приёмника нашего сеанса нет вовсе, и
 * `finishPairing` проверял владельца только когда `byUserId` задан. Кошелёк звал ядро без
 * него — значит подсмотревший чужой QR вписывал код в название **своей** ссылки и
 * привязывал её к чужой учётной записи: платежи уходили ему.
 *
 * Чинится не осторожностью, а типом и местом: `byUserId` обязателен (забытый вызов падает
 * на сборке — правило BE), а приёмник только **предлагает** ссылку; применяет её владелец
 * своим сеансом на `/{locale}/w/[code]`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { proposalVerdict } from "@/lib/pay-link/pairing";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("приёмник кошелька не применяет привязку", () => {
  const route = strip(read("src/app/api/wallet-pair/[code]/route.ts"));

  it("не зовёт ядро завершения", () => {
    expect(route).not.toMatch(/finishPairing/);
  });

  it("не пишет платёжную ссылку сам", () => {
    expect(route).not.toMatch(/applyPayLink|consumePairing/);
  });

  it("предлагает ссылку владельцу", () => {
    expect(route).toMatch(/proposePairing/);
  });

  it("отвечает кошельку, что ждёт владельца", () => {
    expect(route).toMatch(/awaiting_owner/);
  });
});

describe("владелец кода доказан по построению", () => {
  const core = strip(read("src/lib/pay-link/pairing-finish.ts"));

  it("byUserId обязателен — забытый вызов падает на сборке", () => {
    expect(core).toMatch(/byUserId:\s*string;/);
    expect(core).not.toMatch(/byUserId\?:/);
  });

  it("проверка владельца безусловная", () => {
    expect(core).not.toMatch(/if\s*\(\s*input\.byUserId\s*&&/);
    expect(core).toMatch(/input\.byUserId\s*!==\s*row!?\.userId/);
  });
});

/**
 * Условие С-9 координатора DEX (23.12.2026): тот же код со **второй, другой** ссылкой
 * гасит код и отменяет ожидающее подтверждение.
 *
 * Без него подсмотревший чужой QR подменял бы предложение владельца своей ссылкой: номер
 * `pl_…` на экране подтверждения виден, но правило надёжнее глаза. Повтор той же ссылки
 * (оборвалась связь, кошелёк послал заново) остаётся удачей — иначе честный повтор ронял
 * бы работающее сопряжение (условие С-7).
 */
describe("второе предложение по одному коду (С-9)", () => {
  it("первая ссылка записывается", () => {
    expect(proposalVerdict(null, "pl_abc12345678")).toBe("store");
  });

  it("та же ссылка второй раз — та же удача, а не отказ", () => {
    expect(proposalVerdict("pl_abc12345678", "pl_abc12345678")).toBe("same");
  });

  it("другая ссылка — код сгорает", () => {
    expect(proposalVerdict("pl_abc12345678", "pl_zzz99999999")).toBe("conflict");
  });

  it("регистр номера значим: pl_Ab… и pl_ab… принадлежат разным магазинам", () => {
    expect(proposalVerdict("pl_Abc12345678", "pl_abc12345678")).toBe("conflict");
  });
});
