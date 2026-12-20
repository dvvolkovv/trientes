"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { saleRightsFor } from "@/lib/sales/rules";
import { cancelSaleCore } from "@/lib/sales/cancel";
import { addBusinessDays } from "@/lib/cases/sla";
import { ensureCase } from "@/lib/cases/ensure";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import {
  RETURN_REPLY_BUSINESS_DAYS,
  canAnswerReturn,
  canOpenDispute,
  canOpenReturn,
  parseAnswer,
  parseReturnForm,
  returnState,
} from "@/lib/returns/rules";
import { readReturnWindow } from "@/lib/returns/read";
import { isOwnReturnPhoto } from "@/lib/returns/files";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/** Кому в предприятии писать о заявке: тем, кто вправе её решить (`sales: EDIT`). */
async function sellerTargets(companyId: string): Promise<string[]> {
  const { permissionsFor, parsePermissions, can } = await import("@/lib/company-team/permissions");
  const rows = await prisma.companyMember.findMany({
    where: { companyId },
    select: { userId: true, role: true, teamRole: { select: { permissions: true } } },
  });
  return rows
    .filter((m) =>
      can(
        permissionsFor({
          role: m.role,
          rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
        }),
        "sales",
        "EDIT",
      ),
    )
    .map((m) => m.userId);
}

async function notifySeller(input: {
  companyId: string;
  companyName: string;
  requestId: string;
  saleNumber: number;
  kind: "requested" | "disputed";
}): Promise<void> {
  try {
    const ids = await sellerTargets(input.companyId);
    if (ids.length === 0) return;
    const users = await prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/returns/${input.requestId}`;
      const vars = { number: input.saleNumber, company: input.companyName };
      const subject = await rawMessage(locale, `notify.returns.${input.kind}.subject`, vars);
      const body = await rawMessage(locale, `notify.returns.${input.kind}.text`, vars);
      await notifyUser({
        source: "company",
        companyId: input.companyId,
        userId: user.id,
        subject,
        text: `${body}\n${url}`,
        url,
      });
    }
  } catch (e) {
    // Весть — не часть заявки: сбой письма не должен ронять документ (приём `ensureCase`).
    console.error("return_notify_seller_failed", input.requestId, e);
  }
}

/**
 * Покупатель подаёт заявку на возврат (ТЗ: «Вернуть или сообщить о проблеме»).
 *
 * Денег заявка не возвращает — их платит эквайринг, которого нет; на экране это сказано
 * словами. Заявка на чек ровно одна (`saleId @unique`): после отказа путь дальше — спор.
 */
export async function openReturnRequest(
  saleId: string,
  input: { reason: unknown; comment: unknown; photos: unknown },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, buyerUserId: userId },
    select: {
      id: true,
      number: true,
      status: true,
      buyerUserId: true,
      companyId: true,
      createdAt: true,
      termsVersion: true,
      company: { select: { displayName: true, legalName: true } },
      returnRequest: { select: { id: true } },
    },
  });
  if (!sale) return fail("not_found");

  const window = await readReturnWindow(sale);
  const allowed = canOpenReturn({
    sale: { status: sale.status, buyerUserId: sale.buyerUserId },
    viewerId: userId,
    hasRequest: Boolean(sale.returnRequest),
    window,
  });
  if (!allowed.ok) return fail(allowed.reason);

  const parsed = parseReturnForm(input);
  if (!parsed.ok) return fail(parsed.reason);
  // Кадры принимаются только свои и только этого чека (приём `isOwnMedia` в BY): список
  // адресов присылает браузер, и на слово его брать нельзя — чужую ссылку потом показали
  // бы картинкой продавцу и модератору.
  const photos = parsed.value.photos.filter((p) => isOwnReturnPhoto(sale.id, p.url));

  const now = new Date();
  const created = await prisma.returnRequest.create({
    data: {
      saleId: sale.id,
      companyId: sale.companyId,
      buyerUserId: userId,
      reason: parsed.value.reason,
      comment: parsed.value.comment,
      photos: photos.length ? photos : undefined,
      requestedAt: now,
      respondBy: addBusinessDays(now, RETURN_REPLY_BUSINESS_DAYS),
    },
    select: { id: true },
  });

  await notifySeller({
    companyId: sale.companyId,
    companyName: sale.company.displayName ?? sale.company.legalName,
    requestId: created.id,
    saleNumber: sale.number,
    kind: "requested",
  });

  revalidatePath("/[locale]/cabinet/receipts/[saleId]", "page");
  return { ok: true as const, id: created.id };
}

/**
 * Ответ продавца. `ACCEPTED` зовёт **ту же дверь**, что касса (`cancelSaleCore`): у
 * отмены чека один автор, и вторая реализация разошлась бы с первой (правило BI).
 *
 * Право — `sales: EDIT`: решение возвращает деньги и отменяет чек, то есть это касса, а
 * не переписка с покупателем (`customers` тут был бы правом вслепую).
 */
export async function answerReturnRequest(
  companyId: string,
  requestId: string,
  input: { decision: unknown; note: unknown },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  const row = await prisma.returnRequest.findFirst({
    where: { id: requestId, companyId },
    select: {
      id: true,
      saleId: true,
      buyerUserId: true,
      respondBy: true,
      decision: true,
      decidedAt: true,
      disputeOpenedAt: true,
      disputeOutcome: true,
      sale: { select: { number: true } },
    },
  });
  if (!row) return fail("not_found");

  const state = returnState(row, new Date());
  const allowed = canAnswerReturn(state);
  if (!allowed.ok) return fail(allowed.reason);

  const parsed = parseAnswer(input);
  if (!parsed.ok) return fail(parsed.reason);

  // Ответ занимается **первым**, и только потом отменяется чек: иначе два одновременных
  // нажатия могли бы оставить отменённый чек с ответом «отказано» — покупатель читал бы
  // отказ при возвращённом товаре. Сорвавшаяся отмена ответ снимает обратно: инвариант
  // «принято — значит чек отменён» должен держаться в обе стороны.
  const claimed = await prisma.returnRequest.updateMany({
    where: { id: row.id, decision: null, disputeOpenedAt: null },
    data: {
      decision: parsed.value.decision,
      decisionNote: parsed.value.note,
      decidedAt: new Date(),
      decidedById: userId,
    },
  });
  if (claimed.count === 0) return fail("already_answered");

  if (parsed.value.decision === "ACCEPTED") {
    const cancelled = await cancelSaleCore({
      saleId: row.saleId,
      companyId,
      // Причина отмены — слова продавца, а при их отсутствии сам повод: чек обязан
      // объяснять, почему он отменён, и «—» объяснением не является.
      reason: parsed.value.note ?? `return #${row.sale.number}`,
      actorUserId: userId,
      action: "RETURN_ACCEPTED",
    });
    // Чек, отменённый кем-то раньше, цели не мешает: возврат уже состоялся.
    if (!cancelled.ok && cancelled.reason !== "already_cancelled") {
      await prisma.returnRequest.updateMany({
        where: { id: row.id, decision: "ACCEPTED" },
        data: { decision: null, decisionNote: null, decidedAt: null, decidedById: null },
      });
      return fail(cancelled.reason);
    }
  }

  if (parsed.value.decision !== "ACCEPTED") {
    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "RETURN_ANSWERED",
      subject: `#${row.sale.number}`,
      meta: { decision: parsed.value.decision },
    });
  }

  if (row.buyerUserId) {
    await notifyInUserLocale({
      userId: row.buyerUserId,
      source: "orders",
      key: `notify.returns.answer.${parsed.value.decision}`,
      vars: { number: row.sale.number },
      path: `/cabinet/receipts/${row.saleId}`,
      companyId,
    });
  }

  revalidatePath(`/[locale]/cabinet/companies/${companyId}/returns`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/returns/[requestId]`, "page");
  return { ok: true as const };
}

/**
 * Покупатель открывает спор: продавец отказал, предложил не возврат или промолчал дольше
 * срока. Дело живёт в своей очереди `disputes` — тут решают судьбу чужой продажи, а не
 * отвечают человеку (мотив AS).
 */
export async function openReturnDispute(requestId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");

  const row = await prisma.returnRequest.findFirst({
    where: { id: requestId, buyerUserId: userId },
    select: {
      id: true,
      companyId: true,
      respondBy: true,
      decision: true,
      decidedAt: true,
      disputeOpenedAt: true,
      disputeOutcome: true,
      sale: { select: { number: true } },
      company: { select: { displayName: true, legalName: true } },
    },
  });
  if (!row) return fail("not_found");

  const allowed = canOpenDispute(returnState(row, new Date()));
  if (!allowed.ok) return fail(allowed.reason);

  const claimed = await prisma.returnRequest.updateMany({
    where: { id: row.id, disputeOpenedAt: null },
    data: { disputeOpenedAt: new Date() },
  });
  if (claimed.count === 0) return fail("already_disputed");

  const company = row.company.displayName ?? row.company.legalName;
  await ensureCase({
    subjectType: "RETURN_DISPUTE",
    subjectId: row.id,
    title: `${company}: #${row.sale.number}`,
    applicantUserId: userId,
  });

  await notifySeller({
    companyId: row.companyId,
    companyName: company,
    requestId: row.id,
    saleNumber: row.sale.number,
    kind: "disputed",
  });

  revalidatePath("/[locale]/cabinet/receipts/[saleId]", "page");
  return { ok: true as const };
}
