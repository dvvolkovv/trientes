import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { OFFLINE_QUEUE_KEY, enqueue, isNetworkFailure, readQueue, removeFromQueue } from "@/lib/offline/queue";

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("очередь без сети", () => {
  it("последняя отметка записи заменяет прежнюю, наличные не дублируются", () => {
    const s = memStore();
    enqueue(s, { id: "b1:att", kind: "attendance", bookingId: "b1", status: "NO_SHOW", at: 1 });
    enqueue(s, { id: "b1:att", kind: "attendance", bookingId: "b1", status: "ATTENDED", at: 2 });
    enqueue(s, { id: "b1:cash", kind: "cash", bookingId: "b1", at: 3 });
    enqueue(s, { id: "b1:cash", kind: "cash", bookingId: "b1", at: 4 });
    const q = readQueue(s);
    expect(q).toHaveLength(2);
    expect(q.find((x) => x.kind === "attendance")).toMatchObject({ status: "ATTENDED" });
    expect(removeFromQueue(s, "b1:cash")).toHaveLength(1);
  });
  it("битая запись в хранилище читается как пустая очередь", () => {
    const s = memStore();
    s.setItem(OFFLINE_QUEUE_KEY, "{oops");
    expect(readQueue(s)).toEqual([]);
    s.setItem(OFFLINE_QUEUE_KEY, JSON.stringify([{ id: 1 }]));
    expect(readQueue(s)).toEqual([]);
  });
  it("сеть или отказ сервера", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isNetworkFailure(new Error("boom"), false)).toBe(true);
    expect(isNetworkFailure(new Error("boom"), true)).toBe(false);
  });
  it("рабочий хранит только билеты, абонементы и чеки — не кабинет", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    const m = sw.match(/const DOC_RE = (\/.*\/);/);
    const re = new Function(`return ${m![1]}`)() as RegExp;
    expect(re.test("/ru/ticket/abc")).toBe(true);
    expect(re.test("/ru/receipt/abc")).toBe(true);
    expect(re.test("/ru/pass/abc")).toBe(true);
    expect(re.test("/ru/pass/activate")).toBe(false);
    expect(re.test("/ru/cabinet/classes")).toBe(false);
  });
});
