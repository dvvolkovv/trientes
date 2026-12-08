/**
 * Ссылки бренда в паспорте (ТЗ WPP 23.2, слайс ET).
 *
 * Главное, что здесь охраняется: сеть выводится **из домена**, и выводится надёжно.
 * `includes` вместо сверки окончания имени хоста опознал бы `t.me.evil.example` как
 * Telegram — то есть чужая страница получила бы метку известной сети.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_SOCIALS,
  SOCIAL_NETWORKS,
  asProductSocials,
  networkOf,
  parseProductSocials,
  socialHost,
  socialLabel,
} from "@/lib/products/socials";

describe("сеть по домену", () => {
  it("опознаёт известные сети, в том числе с www и поддоменом", () => {
    expect(networkOf("https://t.me/brand")).toBe("telegram");
    expect(networkOf("https://www.instagram.com/brand/")).toBe("instagram");
    expect(networkOf("https://m.facebook.com/brand")).toBe("facebook");
    expect(networkOf("https://x.com/brand")).toBe("x");
    expect(networkOf("https://twitter.com/brand")).toBe("x");
    expect(networkOf("https://youtu.be/abc")).toBe("youtube");
  });

  it("чужой хост с именем сети внутри сетью не считается", () => {
    expect(networkOf("https://t.me.evil.example/brand")).toBe("other");
    expect(networkOf("https://instagram.com.evil.example/x")).toBe("other");
    // Логин в адресе: регулярка «начинается на https://instagram.com» прочла бы это как
    // Instagram, а парсер адресов — как логин на чужом хосте (правило CP).
    expect(networkOf("https://instagram.com@evil.example/x")).toBe("other");
  });

  it("незнакомый домен показывается своим хостом", () => {
    const row = { network: networkOf("https://brand.example/news"), url: "https://brand.example/news" };
    expect(row.network).toBe("other");
    expect(socialLabel(row)).toBe("brand.example");
  });

  it("хост читается без www, а негодный адрес не читается вовсе", () => {
    expect(socialHost("https://www.brand.example/x")).toBe("brand.example");
    expect(socialHost("javascript:alert(1)")).toBeNull();
  });
});

describe("разбор списка", () => {
  it("принимает адреса и подставляет сеть", () => {
    const r = parseProductSocials([{ url: " https://t.me/brand " }, { url: "https://brand.example" }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual([
      { network: "telegram", url: "https://t.me/brand" },
      { network: "other", url: "https://brand.example" },
    ]);
  });

  it("пустые строки формы просто пропускает", () => {
    const r = parseProductSocials([{ url: "" }, { url: "   " }, { url: "https://x.com/brand" }]);
    expect(r.ok && r.value.length).toBe(1);
  });

  it("отвергает не-http, слишком длинный адрес и повтор адреса", () => {
    expect(parseProductSocials([{ url: "javascript:alert(1)" }])).toEqual({ ok: false, reason: "socials_invalid" });
    expect(parseProductSocials([{ url: `https://x.com/${"a".repeat(600)}` }])).toEqual({
      ok: false,
      reason: "socials_invalid",
    });
    expect(parseProductSocials([{ url: "https://x.com/b" }, { url: "https://x.com/b" }])).toEqual({
      ok: false,
      reason: "socials_duplicate",
    });
  });

  it("повтор сети законен — два аккаунта в одной сети бывают", () => {
    const r = parseProductSocials([{ url: "https://t.me/brand" }, { url: "https://t.me/brand_news" }]);
    expect(r.ok && r.value.length).toBe(2);
  });

  it("держит потолок", () => {
    const rows = Array.from({ length: MAX_SOCIALS + 1 }, (_, i) => ({ url: `https://x.com/b${i}` }));
    expect(parseProductSocials(rows)).toEqual({ ok: false, reason: "too_many_socials" });
  });

  it("чтение JSONB негодную строку выбрасывает, а не роняет страницу", () => {
    expect(asProductSocials([{ url: "javascript:alert(1)" }, { url: "https://x.com/b" }])).toEqual([
      { network: "x", url: "https://x.com/b" },
    ]);
    expect(asProductSocials(null)).toEqual([]);
    expect(asProductSocials("junk")).toEqual([]);
  });
});

describe("реестр сетей", () => {
  it("у каждой сети непустые метка и домены, ключи и метки не повторяются", () => {
    const keys = new Set<string>();
    const labels = new Set<string>();
    for (const net of SOCIAL_NETWORKS) {
      expect(net.key).toMatch(/^[a-z]+$/);
      expect(net.label.length).toBeGreaterThan(0);
      expect(net.domains.length).toBeGreaterThan(0);
      for (const d of net.domains) expect(d).not.toMatch(/^www\./);
      expect(keys.has(net.key)).toBe(false);
      expect(labels.has(net.label)).toBe(false);
      keys.add(net.key);
      labels.add(net.label);
    }
    // `other` — исход «домен не узнали», и сетью реестра он быть не должен.
    expect(keys.has("other")).toBe(false);
  });
});
