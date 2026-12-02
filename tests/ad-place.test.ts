import { describe, expect, it } from "vitest";
import { SAME_PLACE_METERS, samePlacePointId } from "@/lib/company-card/ad-place";

// Живой случай Sangita: точка во дворе, место материала — соседнее заведение в
// том же доме, двенадцать метров в стороне (находка CD).
const POINT = { id: "p1", lat: 48.2105932, lon: 16.3768773 };

describe("место материала против точки приёма", () => {
  it("соседнее заведение в том же доме — то же место", () => {
    expect(samePlacePointId({ lat: 48.21059, lon: 16.37704 }, [POINT])).toBe("p1");
  });

  it("другой адрес метку не отнимает", () => {
    expect(samePlacePointId({ lat: 48.2, lon: 16.35 }, [POINT])).toBeNull();
  });

  it("порог считается в метрах и держится на обе стороны", () => {
    // 0,0018° широты ≈ 200 м — уже другой адрес.
    expect(samePlacePointId({ lat: POINT.lat + 0.0018, lon: POINT.lon }, [POINT])).toBeNull();
    // 0,0009° ≈ 100 м — тот же двор.
    expect(samePlacePointId({ lat: POINT.lat + 0.0009, lon: POINT.lon }, [POINT])).toBe("p1");
    expect(SAME_PLACE_METERS).toBe(150);
  });

  it("из двух близких точек выбирается ближайшая", () => {
    const far = { id: "p2", lat: POINT.lat + 0.001, lon: POINT.lon };
    expect(samePlacePointId({ lat: POINT.lat, lon: POINT.lon }, [far, POINT])).toBe("p1");
  });

  it("точка без координат в счёт не идёт", () => {
    expect(samePlacePointId({ lat: 48.21, lon: 16.37 }, [{ id: "p3", lat: null, lon: null }])).toBeNull();
  });

  it("предприятия без точек — место рисуется своей меткой", () => {
    expect(samePlacePointId({ lat: 48.21, lon: 16.37 }, [])).toBeNull();
  });
});
