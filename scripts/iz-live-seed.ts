/**
 * Живой прогон слайса IZ (кошелёк заперт; смена — через проверку).
 *
 * Заводит: человека с личной ссылкой (без второго фактора), второго человека с фактором и
 * личной ссылкой, двух сотрудников очереди `payouts` (проверяющий и утверждающий). Потом
 * сам прогоняет ядро записи и печатает исходы. Уборка — `scripts/iz-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";
import { applyPayLink } from "../src/lib/pay-link/apply";
import { cancelPayoutChange, decidePayoutChange, readPendingPayoutChange } from "../src/lib/pay-link/payout-change";
import { stopPayLink, resumePayLink } from "../src/lib/pay-link/stop";
import { approvalBlockers } from "../src/lib/cases/approval";
import { caseNotBefore } from "../src/lib/cases/not-before";
import type { StaffLevel } from "@prisma/client";

const TAG = "izlive";
const actor = (userId: string) => ({ userId, ip: "127.0.0.1", userAgent: "iz-live" });

async function session(userId: string, mfa: boolean) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5), createdAt: new Date(), mfaAt: mfa ? new Date() : null },
  });
  return token;
}

async function enroll(userId: string, account: string) {
  await beginEnrollment(userId, account);
  await prisma.staffMfa.update({ where: { userId }, data: { confirmedAt: new Date(Date.now() - 30 * 864e5) } });
}

async function link(userId: string, linkId: string, merchantId: string, merchantName: string) {
  await prisma.personalPayLink.create({
    data: { userId, linkId, bindCode: "BINDOLD1", merchantId, merchantName, unit: "usd", checkedAt: new Date() },
  });
}

async function staff(suffix: string, level: StaffLevel) {
  const user = await prisma.user.create({ data: { username: `${TAG}_${suffix}`, name: `IZ ${suffix}`, preferredLocale: "ru", role: "STAFF" } });
  await prisma.staffMember.create({ data: { userId: user.id, title: suffix, accessReviewAt: new Date(Date.now() + 180 * 864e5) } });
  await prisma.staffGrant.create({ data: { userId: user.id, queue: "payouts", level } });
  await enroll(user.id, `${user.username}@trientes.org`);
  return { ...user, token: await session(user.id, true) };
}

const info = (merchantId: string, merchant: string) => ({
  merchantId, merchant, title: "", bind: "BINDNEW1", unit: "usd" as const, coinSymbol: null, amount: null,
});

async function main() {
  const anna = await prisma.user.create({ data: { username: `${TAG}_anna`, name: "IZ Анна", preferredLocale: "ru" } });
  await link(anna.id, "pl_IZannaOLD0", "m_izold_a", "Anna Shop");
  const annaToken = await session(anna.id, false);

  const boris = await prisma.user.create({ data: { username: `${TAG}_boris`, name: "IZ Борис", preferredLocale: "ru" } });
  await enroll(boris.id, "izlive_boris@trientes.org");
  await link(boris.id, "pl_IZborisOLD", "m_izold_b", "Boris Shop");
  const borisToken = await session(boris.id, true);

  const handler = await staff("handler", "HANDLE");
  const approver = await staff("approver", "APPROVE");

  const now = new Date();
  const fresh = { enrolled: true, mfaAt: new Date() };
  const base = { target: { kind: "personal" } as const, codeOk: true, freshLoginAt: new Date(), now };

  const r1 = await applyPayLink({ ...base, userId: anna.id, linkId: "pl_IZannaNEW0", info: info("m_iznew_a", "Thief Shop"), actor: actor(anna.id), factor: { enrolled: false, mfaAt: null } });
  console.log("1 без фактора:", JSON.stringify(r1));
  const r1b = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisNEW", info: info("m_iznew_b", "Boris New"), actor: actor(boris.id), factor: { enrolled: true, mfaAt: null } });
  console.log("2 фактор не подтверждён:", JSON.stringify(r1b));
  const r2 = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisNEW", info: info("m_iznew_b", "Boris New"), actor: actor(boris.id), factor: fresh });
  console.log("3 без причины:", JSON.stringify(r2));
  const r3 = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisNEW", info: info("m_iznew_b", "Boris New"), actor: actor(boris.id), factor: fresh, reason: "NEW_PHONE" });
  console.log("4 другой магазин:", JSON.stringify(r3));
  const stillOld = await prisma.personalPayLink.findUnique({ where: { userId: boris.id }, select: { linkId: true } });
  console.log("  ссылка Бориса всё ещё:", stillOld?.linkId);
  const r4 = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisNE2", info: info("m_iznew_c", "Boris Other"), actor: actor(boris.id), factor: fresh, reason: "OTHER" });
  console.log("5 вторая просьба поверх:", JSON.stringify(r4));
  const r5 = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisSAM", info: info("m_izold_b", "Boris Shop"), actor: actor(boris.id), factor: fresh });
  console.log("6 тот же магазин:", JSON.stringify(r5));

  const pending = await readPendingPayoutChange({ kind: "personal" }, boris.id);
  const c = await prisma.complianceCase.findUnique({ where: { subjectType_subjectId: { subjectType: "PAYOUT_CHANGE", subjectId: pending!.id } }, select: { id: true, status: true, risk: true } });
  console.log("7 дело:", JSON.stringify(c));
  const nb = await caseNotBefore("PAYOUT_CHANGE", pending!.id);
  console.log("8 блок одобрения:", JSON.stringify(approvalBlockers({ requiredPending: 0, resubmitDocs: 0, reviewedById: handler.id, meId: approver.id, otherApproversCount: 1, notBefore: nb })));
  const early = await decidePayoutChange({ changeId: pending!.id, approve: true, reason: "", actor: actor(approver.id) });
  console.log("9 одобрение раньше суток:", JSON.stringify(early));

  const stopped = await stopPayLink({ kind: "personal" }, boris.id, actor(boris.id));
  const st = await prisma.personalPayLink.findUnique({ where: { userId: boris.id }, select: { hiddenAt: true, hiddenReason: true } });
  console.log("10 остановка:", stopped, JSON.stringify(st));
  const resumed = await resumePayLink({ kind: "personal" }, boris.id, actor(boris.id));
  console.log("11 возврат:", resumed);

  // Вторая просьба Анны — для экрана модератора (она остаётся висеть до уборки).
  await enroll(anna.id, "izlive_anna@trientes.org");
  await prisma.user.update({ where: { id: anna.id }, data: { contactChangedAt: new Date(Date.now() - 3 * 864e5) } });
  const r6 = await applyPayLink({ ...base, userId: anna.id, linkId: "pl_IZannaNEW0", info: info("m_iznew_a", "Thief Shop"), actor: actor(anna.id), factor: fresh, reason: "STOLEN" });
  console.log("12 просьба Анны (высокий риск):", JSON.stringify(r6));

  const cancelled = await cancelPayoutChange({ target: { kind: "personal" }, userId: boris.id });
  const after = await prisma.complianceCase.findUnique({ where: { id: c!.id }, select: { status: true } });
  console.log("13 отмена Бориса:", cancelled, "дело:", after?.status);
  const r7 = await applyPayLink({ ...base, userId: boris.id, linkId: "pl_IZborisNEW", info: info("m_iznew_b", "Boris New"), actor: actor(boris.id), factor: fresh, reason: "OTHER_SHOP" });
  const p2 = await readPendingPayoutChange({ kind: "personal" }, boris.id);
  const rej = await decidePayoutChange({ changeId: p2!.id, approve: false, reason: "владелец не подтвердил по телефону", actor: actor(approver.id) });
  const row = await prisma.payoutChange.findUnique({ where: { id: p2!.id }, select: { status: true, decisionNote: true } });
  console.log("14 отказ:", JSON.stringify(r7.ok), JSON.stringify(rej), JSON.stringify(row));

  console.log(JSON.stringify({ annaToken, borisToken, handlerToken: handler.token, approverToken: approver.token }));
}

main().finally(() => prisma.$disconnect());
