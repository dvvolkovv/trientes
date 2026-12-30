import { describe, expect, it } from "vitest";
import { parseSuggestion, suggestClassCodes } from "@/lib/classification/suggest";

describe("помощник сопоставления GPC и UNSPSC (слайс JW)", () => {
  it("берёт только восьмизначные коды, без повторов и не больше трёх", () => {
    const raw = JSON.stringify({
      gpc: [{ code: "10000117", title: "Tea - Green" }, { code: "1000", title: "bad" }, { code: "10000117" }, { code: "00000000" }],
      unspsc: [{ code: "5020.17.06", title: "Tea" }, { code: "1" }, { code: "50201707" }, { code: "50201708" }, { code: "50201709" }],
    });
    const out = parseSuggestion(raw, "GOODS")!;
    expect(out.gpc).toEqual([{ code: "10000117", title: "Tea - Green" }]);
    expect(out.unspsc.map((c) => c.code)).toEqual(["50201706", "50201707", "50201708"]);
  });

  it("у услуг GPC не бывает, даже если модель его прислала", () => {
    const out = parseSuggestion(JSON.stringify({ gpc: [{ code: "10000117" }], unspsc: [] }), "SERVICES")!;
    expect(out.gpc).toEqual([]);
  });

  it("негодный ответ — не ответ", () => {
    expect(parseSuggestion("не json", "GOODS")).toBeNull();
  });

  it("без пути и без ключа модель не зовётся", async () => {
    const call = (() => { throw new Error("no call"); }) as unknown as typeof fetch;
    expect(await suggestClassCodes({ path: " ", branch: "GOODS" }, call)).toEqual({ ok: false, reason: "path_required" });
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    expect(await suggestClassCodes({ path: "Food › Tea", branch: "GOODS" }, call)).toEqual({ ok: false, reason: "not_configured" });
    if (prev) process.env.OPENAI_API_KEY = prev;
  });
});
