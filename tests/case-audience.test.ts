import { describe, expect, it } from "vitest";
import { pickAudience, type AudienceRow } from "@/lib/cases/audience";
import { countApprovers, type ApproverRow } from "@/lib/cases/approval";

/**
 * Граница: звонок и калитка видят одних и тех же людей.
 *
 * Звонок «дело ждёт второй подписи» зовёт того, кому калитка `decideCase`
 * разрешит нажать «Одобрить». Разойдись они — человек получал бы пуш о деле,
 * которое ему не дают утвердить, или не получал бы о том, которое ждёт именно
 * его. Поэтому отбор проверяется **вместе** со счётом второй подписи.
 */

const NOW = new Date("2026-12-15T12:00:00Z");

function row(p: Partial<AudienceRow> & { userId: string }): AudienceRow {
  return { userId: p.userId, role: p.role ?? "STAFF", revokedAt: p.revokedAt ?? null, grants: p.grants ?? [] };
}

function toApproverRows(rows: AudienceRow[]): ApproverRow[] {
  return rows.flatMap((r): ApproverRow[] =>
    r.grants.length === 0
      ? [{ userId: r.userId, level: null, expiresAt: null, revokedAt: r.revokedAt, role: r.role }]
      : r.grants.map((g) => ({
          userId: r.userId,
          level: g.level,
          expiresAt: g.expiresAt,
          revokedAt: r.revokedAt,
          role: r.role,
        })),
  );
}

const APPROVER = row({
  userId: "approver",
  grants: [{ queue: "points", level: "APPROVE", expiresAt: null }],
});
const HANDLER = row({
  userId: "handler",
  grants: [{ queue: "points", level: "HANDLE", expiresAt: null }],
});
const WATCHER = row({
  userId: "watcher",
  grants: [{ queue: "points", level: "VIEW", expiresAt: null }],
});
const OWNER = row({ userId: "owner", role: "OWNER" });

describe("pickAudience — кого зовёт дело", () => {
  it("на утверждение зовёт только тех, кто вправе утвердить", () => {
    const rows = [APPROVER, HANDLER, WATCHER, OWNER];
    expect(pickAudience(rows, ["points"], "APPROVE", NOW)).toEqual(["approver", "owner"]);
  });

  it("на работу по делу зовёт и ведущего, и утверждающего, но не наблюдателя", () => {
    const rows = [APPROVER, HANDLER, WATCHER, OWNER];
    expect(pickAudience(rows, ["points"], "HANDLE", NOW)).toEqual(["approver", "handler", "owner"]);
  });

  it("исключённого не зовёт: проверивший сам себя не утверждает", () => {
    const rows = [APPROVER, OWNER];
    expect(pickAudience(rows, ["points"], "APPROVE", NOW, ["approver"])).toEqual(["owner"]);
  });

  it("пустое исключение ничего не отнимает", () => {
    expect(pickAudience([APPROVER], ["points"], "APPROVE", NOW, [null, undefined])).toEqual(["approver"]);
  });

  it("истёкший срок права гасит его сам", () => {
    const stale = row({
      userId: "stale",
      grants: [{ queue: "points", level: "APPROVE", expiresAt: new Date("2026-12-01T00:00:00Z") }],
    });
    expect(pickAudience([stale], ["points"], "APPROVE", NOW)).toEqual([]);
  });

  it("отозванного сотрудника не зовёт", () => {
    const gone = row({
      userId: "gone",
      revokedAt: new Date("2026-12-10T00:00:00Z"),
      grants: [{ queue: "points", level: "APPROVE", expiresAt: null }],
    });
    expect(pickAudience([gone], ["points"], "APPROVE", NOW)).toEqual([]);
  });

  it("чужая очередь не считается", () => {
    const other = row({
      userId: "ads",
      grants: [{ queue: "ads", level: "APPROVE", expiresAt: null }],
    });
    expect(pickAudience([other], ["points"], "APPROVE", NOW)).toEqual([]);
  });

  it("любая из двух очередей объекта годится (жалоба на точку)", () => {
    const reports = row({
      userId: "reports",
      grants: [{ queue: "pointReports", level: "APPROVE", expiresAt: null }],
    });
    expect(pickAudience([reports], ["points", "pointReports"], "APPROVE", NOW)).toEqual(["reports"]);
  });

  it("человека не зовёт дважды, даже если прав у него два", () => {
    const two = row({
      userId: "two",
      grants: [
        { queue: "points", level: "APPROVE", expiresAt: null },
        { queue: "pointReports", level: "APPROVE", expiresAt: null },
      ],
    });
    expect(pickAudience([two], ["points", "pointReports"], "APPROVE", NOW)).toEqual(["two"]);
  });

  it("обычный посетитель адресатом не бывает", () => {
    const user = row({ userId: "u", role: "USER" });
    expect(pickAudience([user], ["points"], "HANDLE", NOW)).toEqual([]);
  });
});

describe("звонок и калитка согласны", () => {
  const cases: AudienceRow[][] = [
    [APPROVER, HANDLER, WATCHER, OWNER],
    [HANDLER, WATCHER],
    [OWNER],
    [
      row({ userId: "stale", grants: [{ queue: "points", level: "APPROVE", expiresAt: new Date("2026-12-01T00:00:00Z") }] }),
      row({ userId: "gone", revokedAt: NOW, grants: [{ queue: "points", level: "APPROVE", expiresAt: null }] }),
    ],
    [row({ userId: "admin", role: "ADMIN" }), APPROVER],
  ];

  it("сколько зовём — столько и вправе подписать", () => {
    for (const rows of cases) {
      const called = pickAudience(rows, ["points"], "APPROVE", NOW, ["reviewer"]);
      expect(called.length).toBe(countApprovers(toApproverRows(rows), "reviewer", NOW));
    }
  });

  it("проверивший не в числе ни там, ни там", () => {
    const rows = [APPROVER, OWNER];
    expect(pickAudience(rows, ["points"], "APPROVE", NOW, ["owner"])).toEqual(["approver"]);
    expect(countApprovers(toApproverRows(rows), "owner", NOW)).toBe(1);
  });
});
