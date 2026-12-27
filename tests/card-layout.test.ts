import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  PASSPORT_BLOCKS,
  blockApplies,
  blocksFor,
  type PassportBlock,
} from "@/lib/products/card-layout";
import { PRODUCT_KINDS } from "@/lib/products/kinds";
import { originApplies } from "@/lib/products/origin";
import { sizeChartApplies } from "@/lib/products/size-chart";

describe("раскладка карточки по типу позиции", () => {
  it("у каждого типа свой набор, и он не пустой", () => {
    for (const kind of PRODUCT_KINDS) {
      const blocks = blocksFor(kind);
      expect(blocks.length, kind).toBeGreaterThan(0);
      // Описание, документы и применение есть у всех: это разговор о самой позиции.
      expect(blocks, kind).toContain("usage");
      expect(blocks, kind).toContain("documents");
    }
  });

  it("товарные блоки не показываются услуге, занятию, броне и абонементу", () => {
    const goodsOnly: PassportBlock[] = ["gtin", "ingredients", "origin", "customs", "sizeChart"];
    for (const block of goodsOnly) {
      expect(blockApplies("GOODS", block), block).toBe(true);
      for (const kind of ["SERVICE", "CLASS", "BOOKING", "PASS", "DIGITAL"] as const) {
        expect(blockApplies(kind, block), `${kind}/${block}`).toBe(false);
      }
    }
  });

  it("расписание у занятия, услуги и аренды (JF), уроки только у цифрового", () => {
    for (const kind of PRODUCT_KINDS) {
      expect(blockApplies(kind, "schedule"), kind).toBe(kind === "CLASS" || kind === "SERVICE" || kind === "BOOKING");
      expect(blockApplies(kind, "lessons"), kind).toBe(kind === "DIGITAL");
    }
  });

  it("гарантия и экспортный контроль — у вещи, которую везут через границу", () => {
    for (const kind of PRODUCT_KINDS) {
      const physicalOrDigital = kind === "GOODS" || kind === "DIGITAL";
      expect(blockApplies(kind, "warranty"), kind).toBe(physicalOrDigital);
      expect(blockApplies(kind, "exportControl"), kind).toBe(physicalOrDigital);
    }
  });

  it("у цифрового товара нет места, у остальных есть", () => {
    for (const kind of PRODUCT_KINDS) {
      expect(blockApplies(kind, "nearby"), kind).toBe(kind !== "DIGITAL");
    }
  });

  it("незнакомый тип получает только общее: товарных блоков ему не показываем", () => {
    expect(blockApplies("NOPE", "gtin")).toBe(false);
    expect(blockApplies("NOPE", "origin")).toBe(false);
    expect(blockApplies("NOPE", "usage")).toBe(true);
    expect(blockApplies("NOPE", "documents")).toBe(true);
  });

  it("прежние правила происхождения и сетки читают тот же реестр", () => {
    for (const kind of PRODUCT_KINDS) {
      expect(originApplies(kind), kind).toBe(blockApplies(kind, "origin"));
      expect(sizeChartApplies(kind), kind).toBe(blockApplies(kind, "sizeChart"));
    }
  });

  it("у каждого блока реестра есть хотя бы один тип, которому он нужен", () => {
    for (const block of PASSPORT_BLOCKS) {
      const used = PRODUCT_KINDS.some((kind) => blockApplies(kind, block));
      expect(used, block).toBe(true);
    }
  });

  it("второго реестра раскладки в проекте нет: правило читают из card-layout", () => {
    // Своя копия «этот блок только у товара» разошлась бы с первой (болезнь AU).
    const root = path.join(process.cwd(), "src");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) {
          const src = fs.readFileSync(p, "utf8");
          if (p.endsWith(path.join("products", "card-layout.ts"))) continue;
          if (/kind\s*===\s*"GOODS"/.test(src)) offenders.push(path.relative(root, p));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});

describe("возрастная заслонка и раскладка", () => {
  it("порог читается только у тех типов, которые эти поля заявляют", () => {
    // Товар с «алкоголем» закрыт заслонкой; занятие с тем же остатком в базе — нет:
    // объясняющего блока у него не рисуется, и «18+» без причины было бы тупиком.
    expect(blockApplies("GOODS", "restrictions")).toBe(true);
    expect(blockApplies("CLASS", "restrictions")).toBe(false);
    expect(blockApplies("CLASS", "exportControl")).toBe(false);
  });
});
