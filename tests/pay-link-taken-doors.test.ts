import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Номер ссылки один на платформу (В-7): каждая дверь, решающая о записи ссылки, обязана
 * спросить `linkTakenElsewhere`. Забытая дверь — это вторая учётка с той же кнопкой.
 */
const DOORS = [
  "src/lib/pay-link/apply.ts",
  "src/app/actions/pay-link.ts",
  "src/app/actions/personal-pay.ts",
  "src/lib/pay-link/sweep.ts",
];

describe("проверка занятости номера ссылки стоит в каждой двери", () => {
  for (const file of DOORS) {
    it(file, () => {
      expect(readFileSync(file, "utf8")).toContain("linkTakenElsewhere(");
    });
  }

  it("номер уникален в каждой таблице ссылок", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    for (const model of ["CompanyPayLink", "PersonalPayLink"]) {
      const body = schema.slice(schema.indexOf(`model ${model} {`));
      expect(body.slice(0, body.indexOf("\n}"))).toMatch(/linkId\s+String\s+@unique/);
    }
  });

  it("код в названии ссылки больше ничего не доказывает (С-8)", () => {
    for (const file of DOORS.concat("src/lib/pay-link/pairing-finish.ts")) {
      expect(readFileSync(file, "utf8")).not.toContain("titleHasCode");
    }
  });
});
