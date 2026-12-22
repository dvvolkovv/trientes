import { describe, it, expect, vi } from "vitest";
import {
  FollowUpQueue,
  FOLLOW_UP_CAP,
  buildFollowUpPrompt,
  type FollowUpRunDeps,
} from "../followUps";

type RunOutcome = { canceled: boolean };
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Each run() call is held open until the test resolves it — like a live
// claude process that is still working.
function makeHarness() {
  let clock = 1_000_000;
  const queue = new FollowUpQueue({ now: () => clock });
  const runs: { prompt: string; done: Deferred<RunOutcome> }[] = [];
  const replies: string[] = [];
  const deps: FollowUpRunDeps = {
    reply: vi.fn(async (text: string) => {
      replies.push(text);
    }),
    run: vi.fn((prompt: string) => {
      const done = deferred<RunOutcome>();
      runs.push({ prompt, done });
      return done.promise;
    }),
  };
  return {
    queue,
    deps,
    runs,
    replies,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("FollowUpQueue", () => {
  it("runs a prompt at once when nothing is running", async () => {
    const h = makeHarness();
    const p = h.queue.submit(1, "сделай A", h.deps);
    expect(h.runs.map((r) => r.prompt)).toEqual(["сделай A"]);
    expect(h.queue.isBusy(1)).toBe(true);
    h.runs[0].done.resolve({ canceled: false });
    await p;
    expect(h.queue.isBusy(1)).toBe(false);
    expect(h.replies).toEqual([]);
  });

  it("queues a message that arrives during a run and says how long the run goes", async () => {
    const h = makeHarness();
    void h.queue.submit(1, "сделай A", h.deps);
    h.advance(7 * 60_000 + 20_000);
    const ownReply = vi.fn().mockResolvedValue(undefined);
    await h.queue.submit(1, "ещё B", { ...h.deps, reply: ownReply });

    expect(h.runs).toHaveLength(1);
    expect(h.queue.size(1)).toBe(1);
    const msg = ownReply.mock.calls[0][0] as string;
    expect(msg).toContain("принял");
    expect(msg).toContain("учту в текущей задаче");
    expect(msg).toContain("идёт 7 мин");
    expect(msg).toContain("/cancel");
  });

  it("says «меньше минуты» for a run that has just started", async () => {
    const h = makeHarness();
    void h.queue.submit(1, "сделай A", h.deps);
    h.advance(20_000);
    await h.queue.submit(1, "ещё B", h.deps);
    expect(h.replies[0]).toContain("идёт меньше минуты");
  });

  it("after the run ends sends all queued messages as one follow-up, in order", async () => {
    const h = makeHarness();
    const first = h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "ещё B", h.deps);
    await h.queue.submit(1, "и C", h.deps);
    expect(h.runs).toHaveLength(1);

    h.runs[0].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    expect(h.runs[1].prompt).toBe(
      "Пока ты работал, владелец дописал (по порядку):\n" +
        "1) ещё B\n" +
        "2) и C\n" +
        "Учти это в текущей задаче и продолжи.",
    );
    expect(h.queue.size(1)).toBe(0);
    expect(h.queue.isBusy(1)).toBe(true);

    h.runs[1].done.resolve({ canceled: false });
    await first;
    expect(h.runs).toHaveLength(2);
    expect(h.queue.isBusy(1)).toBe(false);
  });

  it("a message that arrives during the follow-up goes as the next follow-up", async () => {
    const h = makeHarness();
    const first = h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "ещё B", h.deps);
    h.runs[0].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));

    await h.queue.submit(1, "и C", h.deps);
    h.runs[1].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(h.runs).toHaveLength(3));
    expect(h.runs[2].prompt).toContain("1) и C");
    expect(h.runs[2].prompt).not.toContain("ещё B");

    h.runs[2].done.resolve({ canceled: false });
    await first;
    expect(h.queue.isBusy(1)).toBe(false);
  });

  it("times the elapsed minutes from the start of the current (follow-up) run", async () => {
    const h = makeHarness();
    void h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "ещё B", h.deps);
    h.advance(30 * 60_000);
    h.runs[0].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    h.advance(3 * 60_000);
    const ownReply = vi.fn().mockResolvedValue(undefined);
    await h.queue.submit(1, "и C", { ...h.deps, reply: ownReply });
    expect(ownReply.mock.calls[0][0]).toContain("идёт 3 мин");
  });

  it(`caps the queue at ${FOLLOW_UP_CAP} and refuses the next message`, async () => {
    const h = makeHarness();
    const first = h.queue.submit(1, "сделай A", h.deps);
    for (let i = 1; i <= FOLLOW_UP_CAP; i++) {
      await h.queue.submit(1, `сообщение ${i}`, h.deps);
    }
    expect(h.queue.size(1)).toBe(FOLLOW_UP_CAP);

    const ownReply = vi.fn().mockResolvedValue(undefined);
    await h.queue.submit(1, "лишнее", { ...h.deps, reply: ownReply });
    expect(h.queue.size(1)).toBe(FOLLOW_UP_CAP);
    expect(ownReply.mock.calls[0][0]).toMatch(/очередь полна/);

    h.runs[0].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    expect(h.runs[1].prompt).toContain(`${FOLLOW_UP_CAP}) сообщение ${FOLLOW_UP_CAP}`);
    expect(h.runs[1].prompt).not.toContain("лишнее");
    h.runs[1].done.resolve({ canceled: false });
    await first;
  });

  it("splits a follow-up that would not fit one argv string; nothing is dropped", async () => {
    let clock = 0;
    const queue = new FollowUpQueue({ now: () => clock, maxBytes: 100 });
    const runs: { prompt: string; done: Deferred<RunOutcome> }[] = [];
    const deps: FollowUpRunDeps = {
      reply: vi.fn().mockResolvedValue(undefined),
      run: (prompt) => {
        const done = deferred<RunOutcome>();
        runs.push({ prompt, done });
        return done.promise;
      },
    };
    const first = queue.submit(1, "сделай A", deps);
    const long = "ж".repeat(30); // 60 bytes in UTF-8
    await queue.submit(1, `${long} 1`, deps);
    await queue.submit(1, `${long} 2`, deps);
    await queue.submit(1, `${long} 3`, deps);
    clock += 1;

    runs[0].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1].prompt).toContain(`1) ${long} 1`);
    expect(runs[1].prompt).not.toContain(`${long} 2`);
    expect(queue.size(1)).toBe(2);

    runs[1].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(runs).toHaveLength(3));
    runs[2].done.resolve({ canceled: false });
    await vi.waitFor(() => expect(runs).toHaveLength(4));
    runs[3].done.resolve({ canceled: false });
    await first;
    const sent = runs.slice(1).map((r) => r.prompt).join("\n");
    for (const n of [1, 2, 3]) expect(sent).toContain(`${long} ${n}`);
    expect(queue.isBusy(1)).toBe(false);
  });

  it("clear() drops the queue, reports the count, and no follow-up starts", async () => {
    const h = makeHarness();
    const first = h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "ещё B", h.deps);
    await h.queue.submit(1, "и C", h.deps);

    expect(h.queue.clear(1)).toBe(2);
    expect(h.queue.clear(1)).toBe(0);

    h.runs[0].done.resolve({ canceled: true });
    await first;
    expect(h.runs).toHaveLength(1);
    expect(h.queue.isBusy(1)).toBe(false);
  });

  it("a message written after /cancel runs without continuing the stopped task", async () => {
    const h = makeHarness();
    const first = h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "лучше сделай D", h.deps);
    h.runs[0].done.resolve({ canceled: true });
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    expect(h.runs[1].prompt).toContain("1) лучше сделай D");
    expect(h.runs[1].prompt).toContain("/cancel");
    expect(h.runs[1].prompt).toContain("не продолжай");
    h.runs[1].done.resolve({ canceled: false });
    await first;
  });

  it("a failed run does not strand the queue", async () => {
    const h = makeHarness();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = h.queue.submit(1, "сделай A", h.deps);
    await h.queue.submit(1, "ещё B", h.deps);
    h.runs[0].done.reject(new Error("telegram down"));
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    expect(h.runs[1].prompt).toContain("1) ещё B");
    h.runs[1].done.resolve({ canceled: false });
    await first;
    expect(h.queue.isBusy(1)).toBe(false);
    err.mockRestore();
  });

  it("keeps users apart", async () => {
    const h = makeHarness();
    void h.queue.submit(1, "A от первого", h.deps);
    void h.queue.submit(2, "A от второго", h.deps);
    expect(h.runs.map((r) => r.prompt)).toEqual(["A от первого", "A от второго"]);
    await h.queue.submit(1, "B от первого", h.deps);
    expect(h.queue.size(1)).toBe(1);
    expect(h.queue.size(2)).toBe(0);
  });
});

describe("buildFollowUpPrompt", () => {
  it("numbers the messages and asks to continue the current task", () => {
    expect(buildFollowUpPrompt(["раз", "два"], false)).toBe(
      "Пока ты работал, владелец дописал (по порядку):\n1) раз\n2) два\nУчти это в текущей задаче и продолжи.",
    );
  });
});
