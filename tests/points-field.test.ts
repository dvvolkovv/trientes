import { describe, expect, it } from "vitest";
import { layoutPointsField, projectToField } from "@/lib/points-field";

describe("проекция поля точек", () => {
  it("нулевой меридиан и равнотор — середина поля", () => {
    expect(projectToField(0, 0)).toEqual({ x: 50, y: 25 });
  });

  it("Вена попадает в Европу", () => {
    const { x, y } = projectToField(48.2104, 16.3767);
    expect(x).toBeCloseTo(54.55, 1);
    expect(y).toBeCloseTo(11.61, 1);
  });

  it("южное полушарие — ниже середины, западное — левее", () => {
    const sydney = projectToField(-33.87, 151.2);
    expect(sydney.y).toBeGreaterThan(25);
    expect(sydney.x).toBeGreaterThan(50);
    const newYork = projectToField(40.71, -74);
    expect(newYork.x).toBeLessThan(50);
    expect(newYork.y).toBeLessThan(25);
  });

  it("негодные координаты подрезаются, а не уводят шарик за поле", () => {
    const far = projectToField(95, 400);
    expect(far.x).toBeLessThanOrEqual(100);
    expect(far.y).toBeGreaterThanOrEqual(0);
    const near = projectToField(-95, -400);
    expect(near.x).toBe(0);
    expect(near.y).toBeCloseTo(48.61, 2);
  });
});

describe("раскладка подписей", () => {
  const vienna = { id: "a", label: "Вена", lat: 48.21, lon: 16.38 };

  it("у правой кромки подпись уходит влево", () => {
    const [tokyo] = layoutPointsField([{ id: "t", label: "Токио", lat: 35.7, lon: 139.7 }]);
    expect(tokyo.side).toBe("left");
    const [placed] = layoutPointsField([vienna]);
    expect(placed.side).toBe("right");
  });

  it("одиночный шарик подпись не сдвигает", () => {
    expect(layoutPointsField([vienna])[0].shift).toBe("none");
  });

  it("соседние шарики разводят подписи вверх и вниз", () => {
    const rows = layoutPointsField([
      vienna,
      { id: "b", label: "Братислава", lat: 48.15, lon: 17.11 },
      { id: "c", label: "Брно", lat: 49.19, lon: 16.61 },
    ]);
    expect(rows.map((r) => r.shift)).toEqual(["none", "up", "down"]);
  });

  it("далёкие друг от друга подписи не трогаются", () => {
    const rows = layoutPointsField([vienna, { id: "d", label: "Дубай", lat: 25.2, lon: 55.3 }]);
    expect(rows.map((r) => r.shift)).toEqual(["none", "none"]);
  });

  it("порядок входа сохраняется — его задаёт карточка", () => {
    const rows = layoutPointsField([vienna, { id: "z", label: "Лима", lat: -12, lon: -77 }]);
    expect(rows.map((r) => r.id)).toEqual(["a", "z"]);
  });
});

describe("место в процентах поля", () => {
  it("высота поля вдвое меньше ширины, и проценты это учитывают", () => {
    // Живой прогон 2 декабря: `top` ставился из единиц поля (11.6 при высоте
    // 50) — шарик Вены оказывался вдвое выше нужного, над кромкой карты.
    const [vienna] = layoutPointsField([{ id: "a", label: "Вена", lat: 48.2104, lon: 16.3767 }]);
    expect(vienna.leftPct).toBeCloseTo(54.55, 1);
    expect(vienna.topPct).toBeCloseTo(23.22, 1);
  });

  it("середина поля — половина обеих сторон", () => {
    const [zero] = layoutPointsField([{ id: "z", label: "0", lat: 0, lon: 0 }]);
    expect(zero.leftPct).toBe(50);
    expect(zero.topPct).toBe(50);
  });
});
