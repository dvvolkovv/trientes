/**
 * Вход через Taler ID: его discovery обещает параметр `iss`, а ответ авторизации его не
 * несёт (живая проверка 23.12.2026) — и библиотека верно обрывает вход по RFC 9207.
 *
 * 62 обрыва в журнале веба с 6 декабря: живые люди не могли войти. Снимаем **одно неверное
 * обещание** в метаданных, а не проверку: пришедший `iss` по-прежнему сверяется с
 * издателем (`oauth4webapi`: `if (iss && iss !== as.issuer) throw`).
 */
import { describe, it, expect } from "vitest";
import { isDiscoveryUrl, stripIssPromise } from "@/lib/taler-id";

describe("какой запрос правим", () => {
  it("правим только discovery", () => {
    expect(isDiscoveryUrl("https://api.talerid.io/oauth/.well-known/openid-configuration")).toBe(true);
  });
  it("токен и профиль не трогаем", () => {
    expect(isDiscoveryUrl("https://api.talerid.io/oauth/token")).toBe(false);
    expect(isDiscoveryUrl("https://api.talerid.io/oauth/me")).toBe(false);
  });
  it("чужой хост с похожим путём — не наш discovery", () => {
    expect(isDiscoveryUrl("https://evil.example/.well-known/openid-configuration")).toBe(false);
  });
  it("мусор вместо адреса ничего не ломает", () => {
    expect(isDiscoveryUrl("не адрес")).toBe(false);
  });
});

describe("снимаем обещание, а не проверку", () => {
  const meta = {
    issuer: "https://api.talerid.io/oauth",
    authorization_endpoint: "https://api.talerid.io/oauth/auth",
    token_endpoint: "https://api.talerid.io/oauth/token",
    userinfo_endpoint: "https://api.talerid.io/oauth/me",
    authorization_response_iss_parameter_supported: true,
  };

  it("флаг снят", () => {
    expect(stripIssPromise(meta)).not.toHaveProperty(
      "authorization_response_iss_parameter_supported",
    );
  });

  it("адреса остаются их — переезд мы переживём", () => {
    const out = stripIssPromise(meta) as Record<string, unknown>;
    expect(out.issuer).toBe(meta.issuer);
    expect(out.token_endpoint).toBe(meta.token_endpoint);
    expect(out.userinfo_endpoint).toBe(meta.userinfo_endpoint);
    expect(out.authorization_endpoint).toBe(meta.authorization_endpoint);
  });

  it("починят у себя — снимать будет нечего, и правило не навредит", () => {
    const honest = { issuer: meta.issuer, token_endpoint: meta.token_endpoint };
    expect(stripIssPromise(honest)).toEqual(honest);
  });

  it("не объект ответом не считается", () => {
    expect(stripIssPromise(null)).toBeNull();
    expect(stripIssPromise("строка")).toBe("строка");
  });
});
