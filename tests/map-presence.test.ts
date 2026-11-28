import { describe, it, expect } from "vitest";
import { mapPresence } from "@/lib/cabinet/map-presence";

const live = { status: "APPROVED" as const, suspendedAt: null };
const point = (over: Partial<{ type: string; status: "PENDING" | "APPROVED" | "REJECTED"; suspendedAt: Date | null }> = {}) => ({
  type: "SHOP",
  status: "APPROVED" as const,
  suspendedAt: null,
  ...over,
});

describe("mapPresence", () => {
  it("молчит у предприятия на модерации — это видно и без подсказки", () => {
    expect(mapPresence({ status: "PENDING", suspendedAt: null, points: [] })).toBeNull();
  });

  it("молчит у снятого надзором — о нём уже говорит красная плашка", () => {
    expect(mapPresence({ status: "APPROVED", suspendedAt: new Date(), points: [] })).toBeNull();
  });

  it("живая точка — сказать нечего", () => {
    expect(mapPresence({ ...live, points: [point()] })).toBeNull();
  });

  it("точек нет вовсе — на карте предприятия нет", () => {
    expect(mapPresence({ ...live, points: [] })).toBe("none");
  });

  it("отклонённая точка — это тоже «нет на карте»", () => {
    expect(mapPresence({ ...live, points: [point({ status: "REJECTED" })] })).toBe("none");
  });

  it("точка подана — ждёт модератора, а не потеряна", () => {
    expect(mapPresence({ ...live, points: [point({ status: "PENDING" })] })).toBe("pending");
  });

  it("точка снята надзором — своё состояние, а не «нет точек»", () => {
    expect(mapPresence({ ...live, points: [point({ suspendedAt: new Date() })] })).toBe("supervised");
  });

  it("живая точка сильнее поданной: подсказка про вторую точку была бы ложной тревогой", () => {
    expect(
      mapPresence({ ...live, points: [point(), point({ status: "PENDING" })] }),
    ).toBeNull();
  });

  it("онлайн-точка — выбор продавца, на карту его не гоним", () => {
    expect(mapPresence({ ...live, points: [point({ type: "ONLINE" })] })).toBeNull();
  });

  it("онлайн-точка не прячет поданную физическую", () => {
    expect(
      mapPresence({ ...live, points: [point({ type: "ONLINE" }), point({ status: "PENDING" })] }),
    ).toBe("pending");
  });
});
