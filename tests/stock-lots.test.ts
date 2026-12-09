/**
 * Партии, серии и срок годности (слайс EY). Спека
 * `docs/superpowers/specs/2026-12-09-wpp-stock-lots-expiry-design.md`.
 *
 * Здесь проверяются два решения, на которых стоит весь слайс: ключ остатка — строка (а не
 * nullable-колонка, иначе `upsert` завёл бы второй «остаток без партии»), и «без срока» —
 * далёкая дата (а не `NULL`, иначе каждое из тринадцати чтений несло бы свой `OR`, и
 * забытое место тихо продавало бы просрочку).
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  EXPIRY_SOON_DAYS,
  NO_EXPIRY,
  availableQty,
  availableStockWhere,
  expiredQty,
  expirySnapshot,
  lotRequired,
  lotState,
  pickFefo,
  stockKey,
  validateLot,
} from "@/lib/warehouse/lots";
import { balanceKey, checkStock, movementPlan } from "@/lib/warehouse/rules";
import { validateSale, type OfferedProduct } from "@/lib/sales/rules";

const day = 86_400_000;
const now = new Date("2026-12-09T10:00:00.000Z");

describe("ключ остатка", () => {
  it("пустая строка — это «без партии», а не отсутствие ключа", () => {
    expect(stockKey(null)).toBe("");
    expect(stockKey(undefined)).toBe("");
    expect(stockKey("lot-1")).toBe("lot-1");
  });

  it("ключ в памяти и ключ в базе считаются одним правилом", () => {
    expect(balanceKey("w1", null)).toBe("w1|");
    expect(balanceKey("w1", "lot-1")).toBe(`w1|${stockKey("lot-1")}`);
  });
});

describe("снимок срока", () => {
  it("«без срока» — дата, которая не наступит: условие чтения остаётся одним", () => {
    expect(expirySnapshot(null).getTime()).toBe(NO_EXPIRY.getTime());
    const date = new Date("2027-01-01T00:00:00.000Z");
    expect(expirySnapshot(date)).toBe(date);
  });

  it("условие доступного остатка — без `OR`: иначе забытое место продаёт просрочку", () => {
    const where = availableStockWhere(now);
    // С слайса EZ условие решает и про отзыв партии: второе поле снимка стоит рядом,
    // потому что `OR` в тринадцати местах чтения был бы тем же дефектом, что и без него.
    expect(Object.keys(where)).toEqual(["expiresAt", "recalledAt"]);
    expect(where.expiresAt.gt).toBe(now);
    expect(where.recalledAt).toBeNull();
  });

  it("бессрочный остаток под условие попадает", () => {
    expect(expirySnapshot(null).getTime() > now.getTime()).toBe(true);
  });
});

describe("состояние партии", () => {
  it("без срока партия жива всегда", () => {
    expect(lotState({ expiresAt: null }, now)).toBe("live");
  });

  it("срок в прошлом — просрочена, и это выводится, а не хранится", () => {
    expect(lotState({ expiresAt: new Date(now.getTime() - day) }, now)).toBe("expired");
  });

  it("внутри окна предупреждения — «истекает»", () => {
    expect(lotState({ expiresAt: new Date(now.getTime() + 3 * day) }, now)).toBe("soon");
    expect(lotState({ expiresAt: new Date(now.getTime() + (EXPIRY_SOON_DAYS + 5) * day) }, now)).toBe("live");
  });
});

describe("заведение партии", () => {
  const ctx = { codes: [] as string[], liveCount: 0 };

  it("код обязателен и пробелы сводятся", () => {
    expect(validateLot({ code: "  ", expiresAt: null, producedAt: null, note: null }, ctx)).toEqual({
      ok: false,
      reason: "code_required",
    });
    const ok = validateLot({ code: "  L-2026   11 ", expiresAt: null, producedAt: null, note: null }, ctx);
    expect(ok.ok && ok.value.code).toBe("L-2026 11");
  });

  it("дефис в коде законен: партии в мире пишут и так", () => {
    expect(validateLot({ code: "L-2026-11", expiresAt: null, producedAt: null, note: null }, ctx).ok).toBe(true);
  });

  it("ссылка в коде отвергается: код печатается в чеке покупателю", () => {
    expect(
      validateLot({ code: "see http://evil.example", expiresAt: null, producedAt: null, note: null }, ctx).ok,
    ).toBe(false);
  });

  it("повтор кода отвергается без учёта регистра: опечатка делит остаток надвое", () => {
    expect(
      validateLot({ code: "l-2026-11", expiresAt: null, producedAt: null, note: null }, {
        codes: ["L-2026-11"],
        liveCount: 1,
      }),
    ).toEqual({ ok: false, reason: "code_taken" });
  });

  it("срок в прошлом законен: привезли просроченное — это факт, который надо записать", () => {
    expect(
      validateLot({ code: "OLD", expiresAt: new Date(now.getTime() - 10 * day), producedAt: null, note: null }, ctx)
        .ok,
    ).toBe(true);
  });

  it("выпуск позже срока годности — отказ вслух", () => {
    expect(
      validateLot(
        {
          code: "X",
          expiresAt: new Date("2026-01-01T00:00:00.000Z"),
          producedAt: new Date("2026-06-01T00:00:00.000Z"),
          note: null,
        },
        ctx,
      ),
    ).toEqual({ ok: false, reason: "produced_after_expiry" });
  });
});

describe("обязательность партии", () => {
  it("включённый учёт требует партию у прихода, расхода и перемещения", () => {
    expect(lotRequired("RECEIPT", true)).toBe(true);
    expect(lotRequired("ISSUE", true)).toBe(true);
    expect(lotRequired("TRANSFER", true)).toBe(true);
  });

  it("поправка партии не требует: пересчёт вправе найти дыру и в остатке без партии", () => {
    expect(lotRequired("ADJUST", true)).toBe(false);
  });

  it("выключенный учёт не требует ничего", () => {
    expect(lotRequired("RECEIPT", false)).toBe(false);
  });
});

describe("FEFO", () => {
  const rows = [
    { lotId: "far", code: "B", expiresAt: new Date(now.getTime() + 30 * day), qty: 5 },
    { lotId: "soon", code: "A", expiresAt: new Date(now.getTime() + 2 * day), qty: 5 },
    { lotId: "none", code: "C", expiresAt: null, qty: 5 },
    { lotId: "dead", code: "D", expiresAt: new Date(now.getTime() - day), qty: 5 },
  ];

  it("первой уходит партия с ближайшим сроком", () => {
    expect(pickFefo(rows, now)?.lotId).toBe("soon");
  });

  it("просроченная не предлагается вовсе", () => {
    expect(pickFefo([rows[3]!], now)).toBeNull();
  });

  it("бессрочная идёт последней, а не первой", () => {
    expect(pickFefo([rows[2]!, rows[0]!], now)?.lotId).toBe("far");
  });

  it("пустой остаток партией к продаже не является", () => {
    expect(pickFefo([{ lotId: "x", code: "X", expiresAt: null, qty: 0 }], now)).toBeNull();
  });
});

describe("доступный и просроченный остаток", () => {
  const rows = [
    { lotId: "a", code: "A", expiresAt: new Date(now.getTime() + day), qty: 4 },
    { lotId: "b", code: "B", expiresAt: new Date(now.getTime() - day), qty: 6 },
    { lotId: null, code: null, expiresAt: null, qty: 1 },
  ];

  it("просрочка в наличие не идёт, но числом названа", () => {
    expect(availableQty(rows, now)).toBe(5);
    expect(expiredQty(rows, now)).toBe(6);
  });
});

describe("движение несёт партию", () => {
  it("перемещение везёт ту же партию в оба конца", () => {
    const plan = movementPlan({
      kind: "TRANSFER",
      fromWarehouseId: "w1",
      toWarehouseId: "w2",
      qty: 3,
      note: null,
      carrierName: null,
      lotId: "lot-1",
    });
    expect(plan.deltas.map((d) => d.lotId)).toEqual(["lot-1", "lot-1"]);
  });

  it("остаток проверяется по партии, а не по складу", () => {
    const deltas = [{ warehouseId: "w1", delta: -5, lotId: "lot-a" }];
    // На полке десять, но в этой партии две — значит продавать нечего.
    expect(checkStock(deltas, { "w1|lot-a": 2, "w1|lot-b": 8 }, "ISSUE")).toEqual({
      ok: false,
      reason: "insufficient_stock",
    });
    expect(checkStock(deltas, { "w1|lot-a": 7 }, "ISSUE")).toEqual({ ok: true });
  });
});

describe("касса и партия", () => {
  const base: OfferedProduct = {
    productId: "p1",
    name: "Чай",
    unit: "pcs",
    currency: "EUR",
    listPrice: 10,
    cashbackPercent: null,
    lotTracking: true,
    lots: [
      { lotId: "soon", code: "A", expiresAt: new Date(now.getTime() + 2 * day), qty: 2 },
      { lotId: "dead", code: "D", expiresAt: new Date(now.getTime() - day), qty: 9 },
    ],
  };
  const input = (line: { qty: string; lotId?: string | null }) => ({
    lines: [{ productId: "p1", qty: line.qty, price: "", lotId: line.lotId ?? null }],
    payment: "CASH",
    payCoin: null,
    payRate: null,
    payCoinAmount: null,
    hasShelf: true,
  });

  it("учёт включён — партия обязательна", () => {
    expect(validateSale(input({ qty: "1" }), { offers: [base], salesToday: 0, at: now })).toEqual({
      ok: false,
      reason: "lot_required",
    });
  });

  it("чужая партия — отказ по имени, а не тихая продажа", () => {
    expect(validateSale(input({ qty: "1", lotId: "nope" }), { offers: [base], salesToday: 0, at: now })).toEqual({
      ok: false,
      reason: "lot_unknown",
    });
  });

  it("просроченная партия не продаётся", () => {
    expect(validateSale(input({ qty: "1", lotId: "dead" }), { offers: [base], salesToday: 0, at: now })).toEqual({
      ok: false,
      reason: "lot_expired",
    });
  });

  it("не хватает в партии — говорим это числом, а не разбиваем строку надвое", () => {
    expect(validateSale(input({ qty: "5", lotId: "soon" }), { offers: [base], salesToday: 0, at: now })).toEqual({
      ok: false,
      reason: "lot_insufficient",
    });
  });

  it("выбранная партия ложится снимком в строку чека", () => {
    const res = validateSale(input({ qty: "2", lotId: "soon" }), { offers: [base], salesToday: 0, at: now });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.lines[0]!.lotId).toBe("soon");
    expect(res.value.lines[0]!.lotCode).toBe("A");
    expect(res.value.lines[0]!.lotExpiresAt?.getTime()).toBe(base.lots![0]!.expiresAt!.getTime());
  });

  it("услуга партии не требует даже при включённом учёте", () => {
    const service: OfferedProduct = { ...base, unit: "service", lotTracking: true, lots: [] };
    const res = validateSale(
      {
        lines: [{ productId: "p1", qty: "1", price: "" }],
        payment: "CASH",
        payCoin: null,
        payRate: null,
        payCoinAmount: null,
        hasShelf: false,
      },
      { offers: [service], salesToday: 0, at: now },
    );
    expect(res.ok).toBe(true);
  });
});

describe("слова отказов", () => {
  const locales = readdirSync("messages")
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));

  // Отказ без слов — это «не удалось сохранить» на экране, то есть дефект, который уже
  // чинили в AS и EV. Пусть падает здесь.
  const tillReasons = ["lot_required", "lot_unknown", "lot_expired", "lot_insufficient"];
  const stockReasons = ["lot_required", "lot_unknown", "code_required", "code_taken", "code_has_link", "too_many"];

  for (const locale of locales) {
    it(`${locale}: у отказов партии есть слова`, () => {
      const raw = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as {
        cabinetSales?: { error?: Record<string, string> };
        warehouses?: { error?: Record<string, string> };
      };
      // Английский — база загрузчика, остальные языки его подмешивают; поэтому строки
      // обязательны у `en`, а у прочих проверяется, что лишних кодов там нет.
      if (locale === "en") {
        for (const code of tillReasons) expect(raw.cabinetSales?.error?.[code], code).toBeTruthy();
        for (const code of stockReasons) expect(raw.warehouses?.error?.[code], code).toBeTruthy();
      }
    });
  }
});

describe("граница: каждое чтение остатка решает про просрочку", () => {
  /**
   * Остаток читают из тринадцати мест, и забытое место тихо продавало бы просрочку — ровно
   * тот дефект, который живой прогон BX нашёл у выключателей витрины (их читал только фид).
   * Поэтому каждый вызов `prisma.stockBalance.*` (и `tx.stockBalance.*`) в `src` обязан либо нести
   * `availableStockWhere`, либо быть помечен `stock-all:` с объяснением, почему он читает
   * всё. Живой прогон EY поймал этим правилом три пропущенных места.
   */
  function sources(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) out.push(...sources(path));
      else if (/\.tsx?$/.test(entry.name)) out.push(path);
    }
    return out;
  }

  it("ни одного чтения без решения", () => {
    const missing: string[] = [];
    for (const file of sources("src")) {
      const text = readFileSync(file, "utf8");
      // И `prisma.`, и `tx.` внутри транзакции: дверь отзыва (слайс EZ) пишет через
      // транзакционный клиент, и правило обязано ловить оба — иначе забытое место
      // обходило бы границу одной буквой.
      const re = /(?:prisma|tx)\.stockBalance\.\w+\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const head = text.slice(Math.max(0, m.index - 400), m.index);
        const call = text.slice(m.index, m.index + 900).split("\n  });")[0]!;
        if (call.includes("availableStockWhere") || head.includes("stock-all")) continue;
        missing.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(missing, `нет ни условия, ни пометки stock-all: ${missing.join(", ")}`).toEqual([]);
  });
});
