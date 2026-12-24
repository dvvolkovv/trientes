import { describe, expect, it } from "vitest";
import { encodeFav, parseFav, returnPathWithFav, stripFav } from "@/lib/favorites/pending";

describe("мягкая стена: отложенная закладка", () => {
  it("кодирует и разбирает обратно", () => {
    expect(parseFav(encodeFav({ kind: "coin", id: "bitcoin" }))).toEqual({ kind: "coin", id: "bitcoin" });
    expect(parseFav("exchange:bybit_spot")).toEqual({ kind: "exchange", id: "bybit_spot" });
    expect(parseFav("card:taler")).toEqual({ kind: "card", id: "taler" });
  });
  it("негодное значение — ничего не отложено", () => {
    for (const v of [null, "", "coin", ":btc", "user:1", "coin:../x", "coin:a b", "coin:" + "a".repeat(200)]) {
      expect(parseFav(v)).toBeNull();
    }
  });
  it("адрес возврата сохраняет свои параметры и заменяет прежний fav", () => {
    const p = returnPathWithFav("/ru/coin/btc", "?tab=chart&fav=coin:eth", { kind: "coin", id: "bitcoin" });
    const u = new URL(p, "https://x");
    expect(u.pathname).toBe("/ru/coin/btc");
    expect(u.searchParams.get("tab")).toBe("chart");
    expect(u.searchParams.getAll("fav")).toEqual(["coin:bitcoin"]);
  });
  it("снятие fav оставляет остальное и якорь", () => {
    expect(stripFav("/ru", "?fav=coin:bitcoin")).toBe("/ru");
    expect(stripFav("/ru/exchanges", "?page=2&fav=exchange:okex", "#top")).toBe("/ru/exchanges?page=2#top");
  });
});
