import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { effectiveRole, manageDenial } from "../src/core/panel-users.js";
import { panelHash } from "../src/panel/routes.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "f".repeat(48);
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });
let pk = "", tenantId = "";

describe("правила людей панели", () => {
  it("организация только сужает права", () => {
    expect(effectiveRole("EDIT", null)).toBe("EDIT");
    expect(effectiveRole("EDIT", "VIEW")).toBe("VIEW");
    expect(effectiveRole("VIEW", "EDIT")).toBe("VIEW");
  });
  it("управляющий — не себе и не другому управляющему", () => {
    const boss = { userRef: "a", manager: true };
    expect(manageDenial(boss, { userRef: "b", manager: false })).toBeNull();
    expect(manageDenial(boss, { userRef: "a", manager: true })).toBe("self");
    expect(manageDenial(boss, { userRef: "c", manager: true })).toBe("target_manager");
    expect(manageDenial({ userRef: "b", manager: false }, { userRef: "d", manager: false })).toBe("not_manager");
  });
});

beforeAll(async () => {
  await purgeTenants(db, { source: "users-test" });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "users-test" } })).json().key;
  tenantId = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "u1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant.id;
});
afterAll(async () => { await purgeTenants(db, { source: "users-test" }); await app.close(); await db.$disconnect(); });

const link = (userRef: string, role: "VIEW" | "EDIT", manager = false) =>
  app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${pk}` }, payload: { userRef, userName: userRef, role, manager, locale: "ru" } });
async function enter(userRef: string, role: "VIEW" | "EDIT", manager = false) {
  const r = await link(userRef, role, manager);
  expect(r.statusCode).toBe(201);
  const e = await app.inject({ url: r.json().path.replace(/^\/books/, "") });
  return String(e.headers["set-cookie"]).split(";")[0];
}
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
const post = (cookie: string, path: string, body: string) =>
  app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: body });

describe("люди и роли в панели", () => {
  it("владелец ограничивает, закрывает и возвращает доступ; это действует сразу", async () => {
    const boss = await enter("boss", "EDIT", true);
    const anna = await enter("anna", "EDIT");
    const page = await app.inject({ url: "/panel/users", headers: { cookie: boss } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Люди и роли");
    const csrf = csrfOf(page.body);
    const annaId = (await db.panelUser.findFirstOrThrow({ where: { tenantId, userRef: "anna" } })).id;
    const bossId = (await db.panelUser.findFirstOrThrow({ where: { tenantId, userRef: "boss" } })).id;

    // Не себе.
    expect((await post(boss, `/panel/users/${bossId}/block`, `csrf=${csrf}&reason=проверка`)).headers.location).toContain("e=self");
    // Без токена формы — отказ.
    expect((await post(boss, `/panel/users/${annaId}/limit`, "csrf=x")).headers.location).toContain("e=csrf");

    // Ограничить просмотром: живой сеанс Анны закрыт, следующий вход — только просмотр.
    expect((await post(boss, `/panel/users/${annaId}/limit`, `csrf=${csrf}`)).headers.location).toContain("done=limit");
    expect((await app.inject({ url: "/panel/", headers: { cookie: anna } })).statusCode).toBe(401);
    const anna2 = await enter("anna", "EDIT");
    const s2 = await db.panelSession.findFirstOrThrow({ where: { tenantId, userRef: "anna", endedAt: null } });
    expect(s2.role).toBe("VIEW");
    expect((await app.inject({ url: "/panel/exports/journal.csv", headers: { cookie: anna2 } })).statusCode).toBe(403);

    // Не управляющий управлять не может.
    // У неё на экране форм нет вовсе; токен сеанса выводим сами — дверь обязана отказать и так.
    const annaPage = (await app.inject({ url: "/panel/users", headers: { cookie: anna2 } })).body;
    expect(annaPage).not.toContain(`/panel/users/${bossId}/`);
    expect(annaPage).toContain("только владелец");
    const annaCsrf = panelHash(`csrf:${panelHash(anna2.split("=")[1])}`);
    expect((await post(anna2, `/panel/users/${bossId}/limit`, `csrf=${annaCsrf}`)).headers.location).toContain("e=not_manager");

    // Закрыть доступ: причина обязательна; после — ни ссылки, ни входа.
    expect((await post(boss, `/panel/users/${annaId}/block`, `csrf=${csrf}&reason=`)).headers.location).toContain("e=reason_required");
    expect((await post(boss, `/panel/users/${annaId}/block`, `csrf=${csrf}&reason=ушла из команды`)).headers.location).toContain("done=block");
    expect((await app.inject({ url: "/panel/", headers: { cookie: anna2 } })).statusCode).toBe(401);
    expect((await link("anna", "EDIT")).json().code).toBe("user_blocked");
    const list = (await app.inject({ url: "/panel/users", headers: { cookie: boss } })).body;
    expect(list).toContain("ушла из команды");

    // Вернуть доступ и снять ограничение.
    expect((await post(boss, `/panel/users/${annaId}/unblock`, `csrf=${csrf}`)).headers.location).toContain("done=unblock");
    expect((await post(boss, `/panel/users/${annaId}/unlimit`, `csrf=${csrf}`)).headers.location).toContain("done=unlimit");
    await enter("anna", "EDIT");
    expect((await db.panelSession.findFirstOrThrow({ where: { tenantId, userRef: "anna", endedAt: null } })).role).toBe("EDIT");

    const actions = (await db.auditEvent.findMany({ where: { tenantId, action: { startsWith: "PANEL_USER_" } } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["PANEL_USER_LIMITED", "PANEL_USER_BLOCKED", "PANEL_USER_UNBLOCKED", "PANEL_USER_UNLIMITED"]));
  });

  it("закрытый человек освобождает место в тарифе", async () => {
    await db.plan.upsert({ where: { key: "users-two" }, create: { key: "users-two", name: "Двое", limits: { users: 2 } }, update: { limits: { users: 2 } } });
    await db.tenant.update({ where: { id: tenantId }, data: { planKey: "users-two" } });
    // boss и anna уже вошли — мест нет.
    expect((await link("carl", "VIEW")).json().code).toBe("users_limit");
    await db.panelUser.updateMany({ where: { tenantId, userRef: "anna" }, data: { blockedAt: new Date(), blockReason: "x" } });
    expect((await link("carl", "VIEW")).statusCode).toBe(201);
    await db.tenant.update({ where: { id: tenantId }, data: { planKey: "free" } });
  });
});
