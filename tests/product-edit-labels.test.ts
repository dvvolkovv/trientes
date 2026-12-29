/**
 * Подписи записей истории паспорта (слайс DY, попутная починка).
 *
 * Живой лог прода 6 декабря показал `MISSING_MESSAGE: cabinetProducts.field.published`:
 * ключа не было ни в одном из двенадцати языков, и история паспорта печатала код вместо
 * слова. На живых паспортах это не было видно только потому, что все семь Sangita
 * бэкфилнуты слайсом DH и записи «опубликован» у них нет — увидел бы первый же
 * продавец, опубликовавший паспорт мастером.
 *
 * Поэтому граница по исходникам, а не по памяти: каждое значение `ProductEdit.field`,
 * которое пишет код, обязано иметь подпись. Тот же приём, что `outbound-timeouts` и
 * `cabinet-back-button`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { TRACKED_FIELDS } from "@/lib/products/validate";
import { fieldLabelKey } from "@/lib/products/field-label";
import { join } from "node:path";

const ROOT = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

/** Значения `field`, которые код действительно записывает в историю паспорта. */
function writtenFields(): string[] {
  const found = new Set<string>();
  for (const file of walk(ROOT)) {
    const src = readFileSync(file, "utf8");
    if (!src.includes("productEdit.create") && !src.includes("productEdit.createMany")) continue;
    for (const m of src.matchAll(/field:\s*"([a-zA-Z_]+)"/g)) found.add(m[1]);
  }
  return [...found].sort();
}

describe("история паспорта читается словами", () => {
  const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8")) as {
    cabinetProducts: { field: Record<string, string> };
  };

  it("у каждой записи истории есть подпись", () => {
    const fields = writtenFields();
    // Обход должен хоть что-то найти: пустой список сделал бы тест декорацией.
    expect(fields.length).toBeGreaterThan(2);
    for (const field of fields) {
      expect(en.cabinetProducts.field[fieldLabelKey(field)], field).toBeTruthy();
    }
  });

  it("подписи заведены и тем полям, которые печатает правка паспорта", () => {
    // `general` пишет правка формы, `published` — подпись согласия (DH), остальные —
    // варианты (DT) и загрузка пачкой (DU).
    for (const field of ["created", "general", "published", "variant_created", "variant_values"]) {
      expect(en.cabinetProducts.field[fieldLabelKey(field)], field).toBeTruthy();
    }
  });
});

describe("поля блоков подписаны на экране согласования", () => {
  it("у каждого поля паспорта есть подпись", () => {
    // Экран согласования блоков (слайс EE) печатает «было → стало» по полям патча, то
    // есть по любому полю `TRACKED_FIELDS`. Забытая подпись упала бы `MISSING_MESSAGE`
    // ровно там, где человек решает судьбу правки.
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8"));
    const labels = en.cabinetProducts?.field ?? {};
    const missing = (TRACKED_FIELDS as readonly string[])
      .map((f) => fieldLabelKey(f))
      .filter((key) => !(key in labels));
    expect(missing).toEqual([]);
  });
});
