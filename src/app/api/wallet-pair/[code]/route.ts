/**
 * Приёмник сопряжения (слайс ID): дверь, в которую стучит **кошелёк**.
 *
 * Маршрут, а не серверное действие: зовёт чужое приложение, у него нет ни нашего сеанса,
 * ни CSRF-токена.
 *
 * **Он ничего не применяет** (починка IG, дыра С-1 от координатора DEX 22.12.2026): код
 * сопряжения виден на экране, и доказать, что сканировал его владелец, нечем ни нам, ни
 * кошельку. Подсмотревший QR вписал бы код в название **своей** ссылки — и платежи ушли бы
 * ему. Поэтому `POST` только **предлагает** ссылку, а применяет её владелец своим сеансом
 * на `/{locale}/w/[code]`; кошельку отвечаем `applied: false` с причиной `awaiting_owner`
 * и адресом подтверждения.
 *
 * `GET` отвечает, к чему подключаются (кошелёк это показывает человеку).
 */
import { NextResponse } from "next/server";
import { normalizePairCode, pairUrl, pairingState, pairingTargetOf } from "@/lib/pay-link/pairing";
import { proposePairing, readPairingByCode } from "@/lib/pay-link/pairing-store";
import { bumpPairAttempt } from "@/lib/pay-link/pairing-limit";
import { parsePayLinkInput } from "@/lib/pay-link/parse";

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

  // Форму ссылки разбираем здесь же: кошельку надо сказать «это не ссылка Trientes» сразу,
  // а не показывать владельцу мусор на экране подтверждения (парсер адресов — правило CP).
  const parsed = parsePayLinkInput(linkRaw);
  if (!parsed.ok) return fail("bad_link");

  const row = await readPairingByCode(code);
  const state = pairingState(row, new Date());
  if (state === "unknown") return fail("code_unknown", 404);
  if (state === "used") return fail("code_used", 409);
  if (state === "expired") return fail("code_expired", 410);
  if (!pairingTargetOf(row!)) return fail("code_unknown", 404);

  const stored = await proposePairing(row!.id, { linkId: parsed.linkId });
  // Второе, другое предложение по тому же коду гасит код (условие С-9): подсмотревший его
  // кошелёк иначе подменил бы ссылку владельца своей. Повтор той же ссылки — та же удача.
  if (stored === "conflict" || stored === "gone") return fail("code_used", 409);

  // Служба об этой ссылке не спрашивается вовсе: спрашивать её будет подтверждение
  // владельца. Иначе чужой код давал бы сканирующему бесплатный запрос к чужой службе.
  return NextResponse.json({
    ok: true,
    applied: false,
    reason: "awaiting_owner",
    confirm_url: pairUrl(code),
  });
}
