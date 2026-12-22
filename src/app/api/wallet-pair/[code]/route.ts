/**
 * Приёмник сопряжения (слайс ID): дверь, в которую стучит **кошелёк**.
 *
 * Маршрут, а не серверное действие: зовёт чужое приложение, у него нет ни нашего сеанса,
 * ни CSRF-токена. Защита — сам код: восемь знаков без похожих букв, десять минут,
 * одноразовый, привязан к учётной записи, и рядом на экране сказано, что чужой код
 * сканировать нельзя (та же модель и та же оговорка, что у QR-входа в кабинет магазина).
 *
 * `GET` отвечает, к чему подключаются (кошелёк это показывает человеку), `POST` подключает
 * через общее ядро `finishPairing` — второй реализации решения тут нет (правило BI).
 */
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { normalizePairCode, pairingState, pairingTargetOf } from "@/lib/pay-link/pairing";
import { readPairingByCode } from "@/lib/pay-link/pairing-store";
import { bumpPairAttempt } from "@/lib/pay-link/pairing-limit";
import { finishPairing } from "@/lib/pay-link/pairing-finish";

export const dynamic = "force-dynamic";

const fail = (code: string, status = 400) => NextResponse.json({ ok: false, code }, { status });

/** Тело не больше килобайта: это `{ "link_id": "pl_…" }`, а не выгрузка. */
async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 1024) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code: raw } = await ctx.params;
  const code = normalizePairCode(raw);
  if (!code) return fail("code_unknown", 404);

  const row = await readPairingByCode(code);
  const state = pairingState(row, new Date());
  if (state === "unknown") return fail("code_unknown", 404);
  if (state === "used") return fail("code_used", 409);
  if (state === "expired") return fail("code_expired", 410);

  const target = pairingTargetOf(row!);
  if (!target) return fail("code_unknown", 404);

  return NextResponse.json({
    ok: true,
    account: row!.username ? `@${row!.username}` : null,
    target: target.kind,
    company: target.kind === "company" ? row!.companyName : undefined,
    expires_at: row!.expiresAt.toISOString(),
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code: raw } = await ctx.params;
  const code = normalizePairCode(raw);
  if (!code) return fail("code_unknown", 404);

  // Потолок попыток считается **до** работы и по самому коду: подбор номера ссылки к
  // чужому коду должен кончаться быстрее, чем начинается (приём BC).
  const attempts = await bumpPairAttempt(code);
  if (attempts.blocked) return fail("too_many", 429);

  const body = await readJson(req);
  const linkRaw = body?.link_id;
  if (typeof linkRaw !== "string") return fail("bad_link");

  const h = await headers();
  const done = await finishPairing({
    rawCode: code,
    rawLink: linkRaw,
    actor: {
      userId: null,
      ip: clientIp(new Request("https://trientes.org", { headers: h })),
      userAgent: h.get("user-agent"),
    },
  });
  if (!done.ok) return fail(done.reason, done.status);

  return NextResponse.json(
    done.applied
      ? { ok: true, applied: true, kind: done.kind }
      : { ok: true, applied: false, effective_at: done.effectiveAt.toISOString() },
  );
}
