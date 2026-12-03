import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  ACTIVE_STATUSES,
  ORDER_DAILY_CALLS,
  ORDER_EVENTS,
  ORDER_PASS_SCORE,
  ORDER_STATUSES,
  canAct,
  parseQuoteLines,
  statusAfterScore,
  validateCall,
  validateNotes,
  validateQuote,
  validateReason,
  validateScore,
  type OrderStatus,
} from "../src/lib/orders/rules";
import { isOrderMediaKind, ORDER_MEDIA_KINDS } from "../src/lib/orders/media-kinds";
import { parseOrderMedia } from "../src/lib/orders/media";
import { dutyState } from "../src/lib/specialists/profile";
import { defaultAvailability } from "../src/lib/specialists/availability";

const NOW = new Date("2026-12-04T13:00:00Z");

const CALL_CTX = {
  self: false,
  profileEnabled: true,
  todayCalls: 0,
  pairActive: false,
  proActive: 0,
  now: NOW,
};
const CALL = { title: "Tap leaks", details: "", address: "", preferredAt: "" };

describe("вызов специалиста", () => {
  it("принимает короткую просьбу и необязательные поля", () => {
    const res = validateCall(CALL, CALL_CTX);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.title).toBe("Tap leaks");
      expect(res.value.details).toBeNull();
      expect(res.value.preferredAt).toBeNull();
    }
  });

  it("порядок проверок — порядок их силы: себя не вызовешь даже без текста", () => {
    const res = validateCall({ ...CALL, title: "" }, { ...CALL_CTX, self: true });
    expect(res).toMatchObject({ ok: false, reason: "self_order" });
  });

  it("выключенный профиль заказа не принимает", () => {
    expect(validateCall(CALL, { ...CALL_CTX, profileEnabled: false })).toMatchObject({
      reason: "profile_off",
    });
  });

  // Второй живой заказ той же пары не заводим: иначе разговор заполняется
  // карточками двух заказов, и человек не разберёт, какой шаг к какому.
  it("живой заказ этой пары отвергает второй вызов", () => {
    expect(validateCall(CALL, { ...CALL_CTX, pairActive: true })).toMatchObject({
      reason: "pair_busy",
    });
  });

  it("суточный потолок вызовов считается по заказчику", () => {
    expect(validateCall(CALL, { ...CALL_CTX, todayCalls: ORDER_DAILY_CALLS })).toMatchObject({
      reason: "daily_limit",
    });
  });

  it("день в прошлом отвергается, сегодняшний — нет", () => {
    expect(validateCall({ ...CALL, preferredAt: "2026-12-03" }, CALL_CTX)).toMatchObject({
      reason: "date_invalid",
    });
    const today = validateCall({ ...CALL, preferredAt: "2026-12-04" }, CALL_CTX);
    expect(today.ok).toBe(true);
    // Конец дня по UTC: часового пояса у пары в данных нет (разбор срока в BF).
    if (today.ok) expect(today.value.preferredAt?.toISOString()).toBe("2026-12-04T23:59:59.000Z");
  });

  it("не дата, а слова — отказ, а не молчаливое «когда-нибудь»", () => {
    expect(validateCall({ ...CALL, preferredAt: "завтра" }, CALL_CTX)).toMatchObject({
      reason: "date_invalid",
    });
  });
});

describe("лестница шагов", () => {
  it("подтверждает выезд только исполнитель и только на вызове", () => {
    expect(canAct("REQUESTED", "accept", "SPECIALIST")).toBe(true);
    expect(canAct("REQUESTED", "accept", "CUSTOMER")).toBe(false);
    expect(canAct("ACCEPTED", "accept", "SPECIALIST")).toBe(false);
  });

  // ТЗ: смета после дефектовки. Цена без осмотра берётся из воздуха.
  it("первая смета требует дефектовки", () => {
    expect(canAct("ACCEPTED", "quote", "SPECIALIST", { hasSurvey: false })).toBe(false);
    expect(canAct("ACCEPTED", "quote", "SPECIALIST", { hasSurvey: true })).toBe(true);
  });

  // Доп. работы — новое согласование, а не правка подписанного (ТЗ).
  it("в работе смета выставляется и без новой дефектовки", () => {
    expect(canAct("IN_PROGRESS", "quote", "SPECIALIST", { hasSurvey: false })).toBe(true);
  });

  it("дефектовка неизменяема после подписанной сметы", () => {
    expect(canAct("ACCEPTED", "survey", "SPECIALIST", { hasSignedQuote: false })).toBe(true);
    expect(canAct("QUOTED", "survey", "SPECIALIST", { hasSignedQuote: true })).toBe(false);
  });

  it("подписывает смету и акт только заказчик", () => {
    expect(canAct("QUOTED", "sign_quote", "CUSTOMER")).toBe(true);
    expect(canAct("QUOTED", "sign_quote", "SPECIALIST")).toBe(false);
    expect(canAct("ACT_PENDING", "sign_act", "CUSTOMER")).toBe(true);
    expect(canAct("ACT_PENDING", "sign_act", "SPECIALIST")).toBe(false);
  });

  it("акт выставляет исполнитель и только в работе", () => {
    expect(canAct("IN_PROGRESS", "act", "SPECIALIST")).toBe(true);
    expect(canAct("QUOTED", "act", "SPECIALIST")).toBe(false);
  });

  // Висящий вечно заказ хуже отменённого с причиной.
  it("отменить может каждая сторона, пока заказ жив", () => {
    for (const status of ACTIVE_STATUSES) {
      expect(canAct(status, "cancel", "CUSTOMER"), status).toBe(true);
      expect(canAct(status, "cancel", "SPECIALIST"), status).toBe(true);
    }
    expect(canAct("DONE", "cancel", "CUSTOMER")).toBe(false);
    expect(canAct("CANCELLED", "cancel", "SPECIALIST")).toBe(false);
  });

  it("оценка ставится один раз и только заказчиком", () => {
    expect(canAct("DONE", "rate", "CUSTOMER", { rated: false })).toBe(true);
    expect(canAct("DONE", "rate", "CUSTOMER", { rated: true })).toBe(false);
    expect(canAct("DONE", "rate", "SPECIALIST", { rated: false })).toBe(false);
    // Спорный заказ оценён уже: второй оценки у него не бывает.
    expect(canAct("DISPUTED", "rate", "CUSTOMER", { rated: true })).toBe(false);
  });

  it("у закрытого заказа не остаётся ни одного действия, кроме оценки", () => {
    const actions = ["accept", "decline", "survey", "quote", "sign_quote", "act", "sign_act"] as const;
    for (const status of ["DECLINED", "CANCELLED"] as OrderStatus[]) {
      for (const a of actions) {
        expect(canAct(status, a, "SPECIALIST"), `${status}/${a}`).toBe(false);
        expect(canAct(status, a, "CUSTOMER"), `${status}/${a}`).toBe(false);
      }
    }
  });
});

describe("смета", () => {
  const LINE = { name: "Replace the tap", qty: "2", unit: "pcs", price: "12.50" };

  it("итог считает сервер, а не браузер", () => {
    const res = validateQuote({ currency: "EUR", note: "", lines: [LINE] });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.total).toBe(25);
      expect(res.value.lines[0]!.sum).toBe(25);
    }
  });

  it("копейки не плывут на дробных количествах", () => {
    const res = validateQuote({
      currency: "EUR",
      note: "",
      lines: [{ name: "Pipe", qty: "0.1", unit: "m", price: "3" }, { ...LINE }],
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.total).toBe(25.3);
  });

  it("пустые строки формы в смету не идут, но пустая смета отвергается", () => {
    const res = validateQuote({
      currency: "EUR",
      note: "",
      lines: [LINE, { name: "", qty: "", unit: "pcs", price: "" }],
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.lines.length).toBe(1);
    expect(validateQuote({ currency: "EUR", note: "", lines: [] })).toMatchObject({
      reason: "lines_required",
    });
  });

  it("ноль, минус и мусор ценой не считаются", () => {
    for (const price of ["0", "-5", "12,5,5", "дорого", ""]) {
      expect(validateQuote({ currency: "EUR", note: "", lines: [{ ...LINE, price }] }), price).toMatchObject(
        { ok: false },
      );
    }
  });

  it("запятая и точка в количестве значат одно", () => {
    const res = validateQuote({ currency: "EUR", note: "", lines: [{ ...LINE, qty: "1,5" }] });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.total).toBe(18.75);
  });

  it("валюта и единица — только из списка", () => {
    expect(validateQuote({ currency: "XXX", note: "", lines: [LINE] })).toMatchObject({
      reason: "currency_invalid",
    });
    expect(
      validateQuote({ currency: "EUR", note: "", lines: [{ ...LINE, unit: "parsec" }] }),
    ).toMatchObject({ reason: "line_unit_invalid" });
  });

  // Крипто-валюты из списка цен исключены (решение BC): монету выбирает платящий.
  it("монетой смета не выставляется", () => {
    expect(validateQuote({ currency: "BTC", note: "", lines: [LINE] })).toMatchObject({
      reason: "currency_invalid",
    });
  });

  it("строки JSONB читаются терпимо, мусор отбрасывается", () => {
    expect(
      parseQuoteLines([
        { name: "ok", qty: 2, unit: "pcs", price: 3, sum: 6 },
        { name: "", qty: 1, price: 1 },
        "nope",
        { name: "no price", qty: 1 },
      ]),
    ).toEqual([{ name: "ok", qty: 2, unit: "pcs", price: 3, sum: 6 }]);
    expect(parseQuoteLines(null)).toEqual([]);
  });

  it("пропавшая сумма строки пересчитывается, а не теряется", () => {
    expect(parseQuoteLines([{ name: "x", qty: 3, unit: "hour", price: 10 }])[0]!.sum).toBe(30);
  });
});

describe("заметки, причины и оценка", () => {
  it("акт без слов не выставляется", () => {
    expect(validateNotes("  ")).toMatchObject({ reason: "notes_required" });
    expect(validateNotes("ok!")).toMatchObject({ ok: true });
  });

  it("причина — тот же порог, что во всём проекте", () => {
    expect(validateReason("no")).toMatchObject({ reason: "reason_required" });
    expect(validateReason("дорого")).toMatchObject({ ok: true });
  });

  it("оценка — целое от 0 до 100", () => {
    expect(validateScore("90", "")).toMatchObject({ ok: true });
    for (const bad of ["101", "-1", "9.5", "", "сто"]) {
      expect(validateScore(bad, ""), bad).toMatchObject({ reason: "score_invalid" });
    }
  });

  // ТЗ: рабочий диапазон 80–100, ниже — спор.
  it("рубеж 80 делит «принято» и «спор»", () => {
    expect(statusAfterScore(ORDER_PASS_SCORE)).toBe("DONE");
    expect(statusAfterScore(ORDER_PASS_SCORE - 1)).toBe("DISPUTED");
    expect(statusAfterScore(100)).toBe("DONE");
  });
});

describe("занятость и снимки", () => {
  // ТЗ: видимость на карте зависит от «свободен / занят». Заказ в работе — та же
  // работа, что внутренняя задача предприятия (DD), но причина своя.
  it("живой заказ делает специалиста занятым", () => {
    const base = { availableNow: true, timezone: "Europe/Prague", availability: defaultAvailability() };
    expect(dutyState(base, NOW)).toBe("free");
    expect(dutyState({ ...base, busyOrder: true }, NOW)).toBe("busy");
    expect(dutyState({ ...base, busyInternal: true }, NOW)).toBe("busy");
  });

  it("вид документа — только из закрытого набора", () => {
    expect(ORDER_MEDIA_KINDS).toEqual(["survey", "act", "review"]);
    expect(isOrderMediaKind("survey")).toBe(true);
    expect(isOrderMediaKind("invoice")).toBe(false);
  });

  it("снимки JSONB читаются терпимо, чужое имя и svg не проходят", () => {
    const good = { name: "a".repeat(24) + ".png", filename: "photo.png", size: 10, mime: "image/png", at: "" };
    expect(parseOrderMedia([good]).length).toBe(1);
    expect(parseOrderMedia([{ ...good, name: "../../etc/passwd" }]).length).toBe(0);
    expect(parseOrderMedia([{ ...good, mime: "image/svg+xml" }]).length).toBe(0);
  });
});

/**
 * Граница слов (приём `merchant-labels.test.ts`): у каждого шага, состояния и
 * отказа есть фраза. Живые прогоны проекта дважды ловили код на экране вместо
 * слов (`TASK_CREATED` в BF, `SLIDES` в CE).
 */
const so = en.serviceOrder as unknown as {
  status: Record<string, string>;
  event: Record<string, string>;
  next: Record<string, Record<string, string>>;
  err: Record<string, string>;
};

describe("слова заказа", () => {
  it("у каждого состояния есть подпись и своя", () => {
    for (const key of ORDER_STATUSES) expect(typeof so.status[key], key).toBe("string");
    expect(new Set(Object.values(so.status)).size).toBe(ORDER_STATUSES.length);
  });

  it("подписей для исчезнувших состояний не остаётся", () => {
    const known = new Set<string>(ORDER_STATUSES);
    for (const key of Object.keys(so.status)) expect(known.has(key), key).toBe(true);
  });

  it("у каждого шага есть фраза, и лишних фраз нет", () => {
    const known = new Set<string>(ORDER_EVENTS);
    for (const key of ORDER_EVENTS) expect(typeof so.event[key], key).toBe("string");
    for (const key of Object.keys(so.event)) expect(known.has(key), key).toBe(true);
  });

  // «Что делать дальше» у сторон разное: заказчик ждёт, исполнитель действует.
  it("у каждой стороны есть своя подсказка на каждое состояние", () => {
    for (const side of ["SPECIALIST", "CUSTOMER"]) {
      for (const status of ORDER_STATUSES) {
        expect(typeof so.next[side]?.[status], `${side}/${status}`).toBe("string");
      }
    }
    // Разными обязаны быть те состояния, где от сторон ждут разного. У отмены
    // ждать нечего ни от кого, и кто отменил — отдельная строка
    // (`cancelledBy.*`), поэтому одна фраза на двоих тут не обезличка, а факт.
    for (const status of ORDER_STATUSES.filter((s) => s !== "CANCELLED")) {
      expect(so.next.SPECIALIST![status], status).not.toBe(so.next.CUSTOMER![status]);
    }
  });

  it("у каждого отказа действий и маршрутов есть свои слова", () => {
    const reasons = [
      "unauth",
      "not_found",
      "not_allowed",
      "reason_required",
      "title_required",
      "title_too_long",
      "details_too_long",
      "address_too_long",
      "date_invalid",
      "daily_limit",
      "pair_busy",
      "pro_overloaded",
      "profile_off",
      "self_order",
      "company_not_allowed",
      "no_quote",
      "lines_required",
      "too_many_lines",
      "line_name_required",
      "line_qty_invalid",
      "line_unit_invalid",
      "line_price_invalid",
      "currency_invalid",
      "note_too_long",
      "notes_required",
      "notes_too_long",
      "score_invalid",
      "review_too_long",
      "too_many",
      "too_large",
      "bad_type",
      "bad_kind",
      "bad_form",
      "bad_name",
      "no_file",
      "forbidden",
      "gone",
      "upload_failed",
    ];
    for (const key of reasons) expect(typeof so.err[key], key).toBe("string");
  });
});
