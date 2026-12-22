// Messages that arrive while a claude run is going are not refused: they wait
// here and reach the same session (the run resumes the saved session id) as one
// follow-up prompt right after the run ends, whatever way it ended.

export const FOLLOW_UP_CAP = 20;
// The prompt goes to claude as one argv string, which Linux caps at 128 KiB
// (MAX_ARG_STRLEN); Cyrillic is two bytes a letter, so 20 long voice messages
// would make spawn throw E2BIG. What does not fit waits for the next follow-up.
export const FOLLOW_UP_MAX_BYTES = 64 * 1024;

export interface FollowUpRunDeps {
  reply: (text: string) => Promise<unknown>;
  /** One full claude run with all its Telegram replies. */
  run: (prompt: string) => Promise<{ canceled: boolean }>;
}

export function buildFollowUpPrompt(items: string[], afterCancel: boolean): string {
  const list = items.map((text, i) => `${i + 1}) ${text}`).join("\n");
  // /cancel has already dropped everything queued before it, so these were
  // written after the stop — continuing the stopped task would undo the stop.
  return afterCancel
    ? `Прошлую задачу владелец остановил (/cancel). После этого он написал (по порядку):\n${list}\nПрошлую задачу не продолжай — сделай это.`
    : `Пока ты работал, владелец дописал (по порядку):\n${list}\nУчти это в текущей задаче и продолжи.`;
}

export class FollowUpQueue {
  private readonly queues = new Map<number, string[]>();
  // Start of the current run; doubles as the "busy" mark. It is set before the
  // first await and cleared only after the queue is found empty, so updates
  // handled concurrently never start a second run and never fall in a gap.
  private readonly runStartedAt = new Map<number, number>();
  private readonly cap: number;
  private readonly maxBytes: number;
  private readonly now: () => number;

  constructor(opts: { cap?: number; maxBytes?: number; now?: () => number } = {}) {
    this.cap = opts.cap ?? FOLLOW_UP_CAP;
    this.maxBytes = opts.maxBytes ?? FOLLOW_UP_MAX_BYTES;
    this.now = opts.now ?? Date.now;
  }

  isBusy(userId: number): boolean {
    return this.runStartedAt.has(userId);
  }

  size(userId: number): number {
    return this.queues.get(userId)?.length ?? 0;
  }

  /** Drops the user's queued messages (for /cancel); returns how many. */
  clear(userId: number): number {
    const dropped = this.size(userId);
    this.queues.delete(userId);
    return dropped;
  }

  async submit(userId: number, prompt: string, deps: FollowUpRunDeps): Promise<void> {
    if (this.runStartedAt.has(userId)) {
      await this.enqueue(userId, prompt, deps);
      return;
    }
    let next: string | null = prompt;
    try {
      while (next !== null) {
        this.runStartedAt.set(userId, this.now());
        let canceled = false;
        try {
          canceled = (await deps.run(next)).canceled;
        } catch (err) {
          // A failed run (Telegram or Redis down) must not strand the queue.
          console.error("[bot] run failed:", err);
        }
        const items = this.takeBatch(userId);
        next = items.length > 0 ? buildFollowUpPrompt(items, canceled) : null;
        if (next !== null) {
          const rest = this.size(userId);
          await deps
            .reply(
              `📨 передаю дописанное (${items.length} сообщ.) в ту же сессию` +
                (rest > 0 ? `; остальные ${rest} — следующим заходом` : ""),
            )
            .catch(() => {});
        }
      }
    } finally {
      this.runStartedAt.delete(userId);
    }
  }

  // Oldest first, as many as fit maxBytes (always at least one: a single
  // Telegram message is at most 4096 letters, far below the argv cap).
  private takeBatch(userId: number): string[] {
    const queue = this.queues.get(userId) ?? [];
    let bytes = 0;
    let n = 0;
    while (n < queue.length) {
      const size = Buffer.byteLength(queue[n], "utf8") + 8; // "NN) " and "\n"
      if (n > 0 && bytes + size > this.maxBytes) break;
      bytes += size;
      n++;
    }
    const batch = queue.splice(0, n);
    if (queue.length === 0) this.queues.delete(userId);
    return batch;
  }

  private async enqueue(userId: number, prompt: string, deps: FollowUpRunDeps): Promise<void> {
    const queue = this.queues.get(userId) ?? [];
    if (queue.length >= this.cap) {
      await deps.reply(
        `⚠️ очередь полна (${this.cap} сообщений) — это сообщение не принял. ` +
          "Дождись конца задачи или /cancel.",
      );
      return;
    }
    queue.push(prompt);
    this.queues.set(userId, queue);
    const startedAt = this.runStartedAt.get(userId) ?? this.now();
    const mins = Math.floor((this.now() - startedAt) / 60_000);
    const elapsed = mins < 1 ? "меньше минуты" : `${mins} мин`;
    await deps.reply(
      `📝 принял — учту в текущей задаче: передам сразу, как закончится текущий заход ` +
        `(идёт ${elapsed}, в очереди: ${queue.length}). /cancel — остановить и сбросить очередь.`,
    );
  }
}
