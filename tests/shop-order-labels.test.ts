import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FINAL_STATUSES } from "@/lib/shop-orders/rules";

/**
 * Граница слов слайса FU: у каждого отказа и каждого состояния заказа есть строка во
 * **всех** языках, и лишних строк нет.
 *
 * Поводов для такой границы в проекте уже накопилось: `TASK_CREATED` кодом на экране
 * (BF), единицы `place`/`visit` без слов (DJ), причина отмены кодом (DJ), `attrOption`
 * ключом в разметке (FT). Код отказа платёжного пути попадёт человеку на экран в самый
 * неудобный момент — когда он уже собрался платить.
 */
const dir = new URL("../messages/", import.meta.url).pathname;
const locales = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));

const read = (locale: string) => JSON.parse(readFileSync(`${dir}${locale}.json`, "utf8"));

/** Все коды, которыми маршруты и компонент отвечают человеку. */
const ERROR_CODES = [
  "failed",
  "offline",
  "bad_body",
  "offer_unavailable",
  "no_pay_link",
  "unit_unsupported",
  "price_not_public",
  "too_many",
  "no_secret",
  "bad_csrf",
  "no_owner",
  "not_found",
  "already_attached",
  "taken",
  "link_mismatch",
  "amount_mismatch",
  "unit_mismatch",
  "not_new",
  "service_silent",
  "bad_invoice",
  "belowMin",
  "aboveMax",
  "tooManyService",
  "unavailable",
  "linkMissing",
  // Оплата записи на занятие (слайс FZ): дверь заказа отвечает и этими кодами.
  "booking_not_found",
  "booking_not_payable",
  // Занятие оплачивает запись, а не заказ по позиции (починка JB).
  "needs_booking",
  "needs_login",
] as const;

const STATUSES = [
  "AWAITING_INVOICE",
  "AWAITING_PAYMENT",
  "PROCESSING",
  "PAID",
  "UNDERPAID",
  "EXPIRED",
  "REFUNDED",
] as const;

describe("слова заказа оплаты", () => {
  it("у каждого отказа есть строка во всех языках", () => {
    for (const locale of locales) {
      const dict = read(locale)?.products?.buyNow?.error ?? {};
      for (const code of ERROR_CODES) {
        expect(typeof dict[code], `${locale}: отказ ${code}`).toBe("string");
        expect(String(dict[code]).trim().length, `${locale}: отказ ${code} пуст`).toBeGreaterThan(0);
      }
    }
  });

  it("у каждого состояния заказа есть слова во всех языках", () => {
    for (const locale of locales) {
      const dict = read(locale)?.products?.order?.status ?? {};
      for (const status of STATUSES) {
        expect(typeof dict[status], `${locale}: состояние ${status}`).toBe("string");
      }
    }
  });

  it("слов для исчезнувших кодов и состояний нет", () => {
    const errors = read("en")?.products?.buyNow?.error ?? {};
    for (const key of Object.keys(errors)) {
      expect(ERROR_CODES as readonly string[], `лишний отказ ${key}`).toContain(key);
    }
    const statuses = read("en")?.products?.order?.status ?? {};
    for (const key of Object.keys(statuses)) {
      expect(STATUSES as readonly string[], `лишнее состояние ${key}`).toContain(key);
    }
  });

  it("конечные статусы названы и у них есть слова", () => {
    for (const status of FINAL_STATUSES) {
      expect(STATUSES as readonly string[]).toContain(status);
    }
  });
});
