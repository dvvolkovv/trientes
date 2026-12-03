import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  DOSSIER_KINDS,
  DOSSIER_REQUESTS_PER_DAY,
  docVisibleTo,
  expiryState,
  parseDecision,
  parseDossierDoc,
  requestButtonVisible,
  requestRefusal,
  viewIsFresh,
  visibleDocIds,
  type AccessRow,
  type RequestGate,
} from "../src/lib/specialists/dossier";

/**
 * Границы слайса DF. Три правила тут стоят дороже остальных, и каждое проверено
 * своим случаем: бумага без доказательства не заводится, частичный доступ не
 * растёт сам, отказ и отзыв доступа не дают.
 */

const base = { kind: "diploma" as const, hasFile: true };

describe("бумага досье", () => {
  it("без файла и без адреса реестра не заводится", () => {
    const res = parseDossierDoc({ kind: "diploma", title: "Мастер" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("proof_required");
  });

  it("одного доказательства довольно — файла или ссылки", () => {
    expect(parseDossierDoc({ ...base }).ok).toBe(true);
    expect(parseDossierDoc({ kind: "license", linkUrl: "https://registry.example/42" }).ok).toBe(true);
  });

  it("ссылка только http(s), и в названии её быть не может", () => {
    const bad = parseDossierDoc({ kind: "license", linkUrl: "javascript:alert(1)" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("link_invalid");
    const inTitle = parseDossierDoc({ ...base, title: "смотри example.com/диплом" });
    expect(inTitle.ok).toBe(false);
    if (!inTitle.ok) expect(inTitle.reason).toBe("link_invalid");
  });

  it("своя рубрика обязательна только у «прочего»", () => {
    const res = parseDossierDoc({ ...base, kind: "other" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("rubric_required");
    const ok = parseDossierDoc({ ...base, kind: "other", kindCustom: "Допуск НБУ" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.kindCustom).toBe("Допуск НБУ");
  });

  it("своя рубрика у знакомого вида не сохраняется: вид и так назван", () => {
    const ok = parseDossierDoc({ ...base, kindCustom: "что-то своё" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.kindCustom).toBeNull();
  });

  it("срок раньше выдачи отвергается вслух", () => {
    const res = parseDossierDoc({ ...base, issuedOn: "2026-05-01", expiresOn: "2025-05-01" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("dates_backwards");
  });

  it("истёкший срок — состояние, а не причина спрятать бумагу", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    expect(expiryState(null, now)).toBeNull();
    expect(expiryState(new Date("2026-12-01T00:00:00Z"), now)).toBe("expired");
    expect(expiryState(new Date("2026-12-20T00:00:00Z"), now)).toBe("soon");
    expect(expiryState(new Date("2027-12-20T00:00:00Z"), now)).toBe("valid");
  });
});

const granted: AccessRow = { status: "GRANTED", scope: "ALL", blocked: false, documentIds: [] };
const partial: AccessRow = { status: "GRANTED", scope: "SELECTED", blocked: false, documentIds: ["a"] };

describe("доступ к досье", () => {
  it("живой доступ — только открытый: отказ и отзыв бумаг не дают", () => {
    expect(docVisibleTo(granted, "a")).toBe(true);
    expect(docVisibleTo({ ...granted, status: "REVOKED" }, "a")).toBe(false);
    expect(docVisibleTo({ ...granted, status: "DENIED" }, "a")).toBe(false);
    expect(docVisibleTo({ ...granted, status: "REQUESTED" }, "a")).toBe(false);
    expect(docVisibleTo(null, "a")).toBe(false);
  });

  // Главное правило слайса: «частично» не расширяется само.
  it("частичный доступ закреплён списком, новая бумага в него не попадает", () => {
    expect(docVisibleTo(partial, "a")).toBe(true);
    expect(docVisibleTo(partial, "b")).toBe(false);
    expect(visibleDocIds(partial, ["a", "b", "c"])).toEqual(["a"]);
    // А доступ целиком — наоборот: он открыт и тому, что добавят позже.
    expect(visibleDocIds(granted, ["a", "b", "c"])).toEqual(["a", "b", "c"]);
  });
});

const gate: RequestGate = {
  canHire: true,
  companyLive: true,
  requestsToday: 0,
  dossierDocs: 2,
  self: false,
  access: null,
};

describe("запрос доступа", () => {
  it("просить вправе кадровик залистованного предприятия", () => {
    expect(requestRefusal(gate)).toBeNull();
    expect(requestRefusal({ ...gate, canHire: false })).toBe("no_right");
    expect(requestRefusal({ ...gate, companyLive: false })).toBe("company_not_live");
    expect(requestRefusal({ ...gate, self: true })).toBe("self");
  });

  it("закрытая человеком дверь сильнее всего прочего", () => {
    const blocked = { status: "DENIED" as const, scope: "ALL" as const, blocked: true, documentIds: [] };
    expect(requestRefusal({ ...gate, access: blocked })).toBe("blocked");
    expect(requestButtonVisible({ ...gate, access: blocked })).toBe(false);
  });

  it("живой запрос на пару один, а открытый доступ просить незачем", () => {
    expect(requestRefusal({ ...gate, access: { ...granted, status: "REQUESTED" } })).toBe("already_asked");
    expect(requestRefusal({ ...gate, access: granted })).toBe("already_open");
  });

  it("прежний отказ или отзыв спросить снова не мешает", () => {
    expect(requestRefusal({ ...gate, access: { ...granted, status: "DENIED" } })).toBeNull();
    expect(requestRefusal({ ...gate, access: { ...granted, status: "REVOKED" } })).toBeNull();
  });

  it("пустое досье — не повод рисовать кнопку, а потолок суток — повод её погасить", () => {
    expect(requestRefusal({ ...gate, dossierDocs: 0 })).toBe("no_dossier");
    expect(requestButtonVisible({ ...gate, dossierDocs: 0 })).toBe(false);
    const limited = { ...gate, requestsToday: DOSSIER_REQUESTS_PER_DAY };
    expect(requestRefusal(limited)).toBe("daily_limit");
    // Кнопка остаётся и гаснет со словами: правило BG о погасшей кнопке.
    expect(requestButtonVisible(limited)).toBe(true);
  });

  it("открытый доступ показывает дверь даже без права просить", () => {
    expect(requestButtonVisible({ ...gate, canHire: false, access: granted })).toBe(false);
    expect(requestButtonVisible({ ...gate, dossierDocs: 0, access: granted })).toBe(true);
  });
});

describe("решение человека", () => {
  it("частичный доступ без бумаг — отказ другими словами, и мы говорим это вслух", () => {
    const res = parseDecision("SELECTED", [], ["a"]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("documents_required");
  });

  it("чужую бумагу в свой доступ не положить", () => {
    const res = parseDecision("SELECTED", ["x"], ["a"]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("unknown_document");
  });

  it("повторы в списке схлопываются, а «больше не спрашивать» закрывает дверь", () => {
    const sel = parseDecision("SELECTED", ["a", "a", "b"], ["a", "b"]);
    expect(sel.ok).toBe(true);
    if (sel.ok) {
      expect(sel.documentIds).toEqual(["a", "b"]);
      expect(sel.scope).toBe("SELECTED");
      expect(sel.status).toBe("GRANTED");
    }
    const deny = parseDecision("DENY", null, []);
    const block = parseDecision("BLOCK", null, []);
    expect(deny.ok && deny.status === "DENIED" && deny.blocked === false).toBe(true);
    expect(block.ok && block.status === "DENIED" && block.blocked === true).toBe(true);
    expect(parseDecision("WHATEVER", null, []).ok).toBe(false);
  });
});

describe("журнал просмотров", () => {
  it("повтор внутри часа обновляет строку, а не плодит", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    expect(viewIsFresh(new Date("2026-12-03T11:30:00Z"), now)).toBe(true);
    expect(viewIsFresh(new Date("2026-12-03T10:30:00Z"), now)).toBe(false);
  });
});

/**
 * Граница слов (приём `merchant-labels.test.ts`): у каждого вида бумаги есть
 * фраза, и фраз для исчезнувших видов не остаётся. Живые прогоны проекта уже
 * дважды ловили код на экране вместо слов (`TASK_CREATED` в BF, `SLIDES` в CE).
 */
describe("слова досье", () => {
  const dossier = (en as unknown as { dossier: Record<string, Record<string, string>> }).dossier;

  it("у каждого вида бумаги есть подпись и лишних подписей нет", () => {
    for (const kind of DOSSIER_KINDS) expect(typeof dossier.kind[kind], kind).toBe("string");
    const known = new Set<string>(DOSSIER_KINDS);
    for (const key of Object.keys(dossier.kind)) expect(known.has(key), key).toBe(true);
  });

  it("у каждого состояния доступа и каждого отказа есть свои слова", () => {
    const access = (dossier.access as unknown as { status: Record<string, string>; scope: Record<string, string> });
    for (const key of ["REQUESTED", "GRANTED", "DENIED", "REVOKED"]) {
      expect(typeof access.status[key], key).toBe("string");
    }
    for (const key of ["ALL", "SELECTED"]) expect(typeof access.scope[key], key).toBe("string");

    // У нанимателя те же состояния названы своими словами: «ожидает вашего
    // решения» на его экране было ложью — решения ждут от специалиста (находка
    // живого прогона DF; прецедент AO «заявителю статус пишется другими словами»).
    const company = (dossier.company as unknown as { status: Record<string, string> }).status;
    for (const key of ["REQUESTED", "GRANTED", "DENIED", "REVOKED"]) {
      expect(typeof company[key], key).toBe("string");
      expect(company[key]).not.toBe(access.status[key]);
    }

    // Правка состава открытого доступа подписана **не** как первое решение:
    // «Открыть всё досье» у уже открытого читалось бы как «ещё не открыто».
    const req = dossier.requests as unknown as Record<string, string>;
    for (const key of ["widenAll", "changePicked"]) expect(typeof req[key], key).toBe("string");
    expect(req.widenAll).not.toBe(req.openAll);
    expect(req.changePicked).not.toBe(req.openSelected);

    const errs = (dossier.request as unknown as { err: Record<string, string> }).err;
    for (const key of [
      "no_right",
      "company_not_live",
      "blocked",
      "already_open",
      "already_asked",
      "no_dossier",
      "self",
      "daily_limit",
      "unauth",
      "not_found",
    ]) {
      expect(typeof errs[key], key).toBe("string");
    }
  });

  it("у каждого отказа формы есть свои слова", () => {
    for (const key of [
      "kind_invalid",
      "rubric_required",
      "too_long",
      "bad_chars",
      "link_invalid",
      "proof_required",
      "date_invalid",
      "dates_backwards",
      "too_many",
      "too_large",
      "bad_type",
      "file_locked",
      "documents_required",
      "unknown_document",
      "decision_invalid",
      "failed",
    ]) {
      expect(typeof dossier.err[key], key).toBe("string");
    }
  });
});
