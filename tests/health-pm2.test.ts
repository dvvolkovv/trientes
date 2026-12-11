import { describe, expect, it } from "vitest";
import { mismatchedLimits, parseMemory, readPmLimits } from "@/lib/health-pm2";

describe("разбор лимита памяти", () => {
  it("читает запись конфига и число pm2", () => {
    expect(parseMemory("1024M")).toBe(1024 * 1024 * 1024);
    expect(parseMemory("512M")).toBe(512 * 1024 * 1024);
    expect(parseMemory("1G")).toBe(1024 ** 3);
    expect(parseMemory(314572800)).toBe(314572800);
  });

  it("непонятное — null: догадка тут хуже молчания", () => {
    expect(parseMemory("много")).toBeNull();
    expect(parseMemory("")).toBeNull();
    expect(parseMemory(0)).toBeNull();
    expect(parseMemory(undefined)).toBeNull();
  });
});

describe("расхождение живого лимита с конфигом", () => {
  it("сошлись — молчим", () => {
    expect(mismatchedLimits([{ name: "web", liveBytes: 100, wantBytes: 100 }])).toEqual([]);
  });

  it("разошлись — называем", () => {
    expect(mismatchedLimits([{ name: "web", liveBytes: 50, wantBytes: 100 }])).toHaveLength(1);
  });

  it("неизвестное значение расхождением не считается: это «не знаем», а не «не сходится»", () => {
    expect(mismatchedLimits([{ name: "web", liveBytes: null, wantBytes: 100 }])).toEqual([]);
    expect(mismatchedLimits([{ name: "x", liveBytes: 100, wantBytes: null }])).toEqual([]);
  });
});

describe("чтение живых лимитов", () => {
  it("сводит ответ pm2 с конфигом по имени процесса", async () => {
    const rows = await readPmLimits(
      async () =>
        JSON.stringify([
          { name: "trientes-web", pm2_env: { max_memory_restart: 314572800 } },
          { name: "чужой", pm2_env: {} },
        ]),
      () => ({ apps: [{ name: "trientes-web", max_memory_restart: "1024M" }] }),
    );
    expect(rows).toEqual([
      { name: "trientes-web", liveBytes: 314572800, wantBytes: 1024 * 1024 * 1024 },
      { name: "чужой", liveBytes: null, wantBytes: null },
    ]);
    expect(mismatchedLimits(rows).map((r) => r.name)).toEqual(["trientes-web"]);
  });
});
