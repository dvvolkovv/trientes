import { describe, expect, it } from "vitest";
import { escapeIcsValue, foldIcsLine, icsFile } from "@/lib/share/ics-text";

describe("текст календаря", () => {
  it("экранирует то, что требует формат", () => {
    expect(escapeIcsValue("a;b,c\\d")).toBe("a\;b\\,c\\\\d");
    expect(escapeIcsValue("две\nстроки")).toBe("две\\nстроки");
  });

  it("короткую строку не трогает", () => {
    expect(foldIcsLine("SUMMARY:Sangita")).toEqual(["SUMMARY:Sangita"]);
  });

  it("длинную складывает, и каждый кусок не длиннее 75 октетов", () => {
    const line = `DESCRIPTION:${"x".repeat(300)}`;
    const parts = foldIcsLine(line);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(line);
  });

  it("русский текст мерит октетами и не рвёт знак надвое", () => {
    const line = `SUMMARY:${"я".repeat(80)}`;
    const parts = foldIcsLine(line);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(line);
  });

  it("файл склеивается переводом CRLF и кончается им же", () => {
    expect(icsFile(["BEGIN:VCALENDAR", "END:VCALENDAR"])).toBe("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
  });
});
