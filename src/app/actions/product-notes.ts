"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { canSee, canWrite, editorCompany, passportMembership } from "@/lib/products/editor-company";
import { stewardCompanyId } from "@/lib/products/notify";
import {
  canReopenNote,
  canResolveNote,
  noteMentions,
  validateNote,
} from "@/lib/products/notes";
import { countOpenNotes, countTodayNotes, readPassportPeople } from "@/lib/products/notes-read";

/**
 * Заметки на блоке паспорта (ТЗ WPP 6.1), слайс FF.
 *
 * Пишет и закрывает тот, кто в рабочем пространстве работает: команда стюарда или
 * подключённый участник (правило ED/EE). Право — `products: VIEW`, а не `EDIT`: стажёр,
 * который видит паспорт и не может сказать «тут противоречие», наблюдателем не является
 * (дословно разбор BP о праве, умеющем только замолчать человека). Снятое надзором или
 * удалённое предприятие разговор не продолжает (правило BP).
 *
 * В журнал предприятия заметки не пишутся: журнал про «кто что изменил», а заметка — слова
 * (решение BP). След у неё свой — она сама, и она не удаляется.
 */

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

type Gate =
  | { ok: false; error: Fail }
  | {
      ok: true;
      userId: string;
      companyId: string;
      companyName: string;
      live: boolean;
      isSteward: boolean;
      /** Работает в предприятии-стюарде и вправе править паспорт (кто правит, тот и гасит). */
      stewardEditor: boolean;
      product: { id: string; name: string; slug: string };
      stewardId: string | null;
    };

async function workspaceGate(companyId: string, productId: string): Promise<Gate> {
  const userId = await viewerId();
  if (!userId) return { ok: false, error: fail("unauth") };
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true, name: true, slug: true, ownerCompanyId: true, createdByCompanyId: true, publishedAt: true },
    }),
  ]);
  if (!product) return { ok: false, error: fail("not_found") };
  if (!company || !canSee(company, "products")) return { ok: false, error: fail("forbidden") };
  const stewardId = stewardCompanyId(product);
  const isSteward = stewardId === company.id;
  const membership = isSteward ? null : await passportMembership(product.id, company.id);
  // Рабочее пространство — для тех, кто в нём работает. Продавец чужого паспорта правит
  // его предложением правки, и заметки паспорта ему не открываем (решение спеки § 2).
  if (!isSteward && !membership) return { ok: false, error: fail("not_in_workspace") };
  const live = company.status === "APPROVED" && !company.suspendedAt && !company.deletedAt;
  return {
    ok: true,
    userId,
    companyId: company.id,
    companyName: company.displayName,
    live,
    isSteward,
    stewardEditor: isSteward && canWrite(company, "products"),
    product: { id: product.id, name: product.name, slug: product.slug },
    stewardId,
  };
}

function touch(companyId: string, productId: string) {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}/workspace`, "page");
}

export async function addProductNote(input: {
  companyId: string;
  productId: string;
  block: unknown;
  body: string;
}) {
  const gate = await workspaceGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  if (!gate.live) return fail("company_unavailable");

  const people = await readPassportPeople({
    productId: gate.product.id,
    stewardCompanyId: gate.stewardId,
    exceptUserId: gate.userId,
  });
  const mentions = noteMentions(input.body, people, gate.userId);

  const [openCount, todayCount] = await Promise.all([
    countOpenNotes(gate.product.id),
    countTodayNotes(gate.companyId),
  ]);
  const check = validateNote({ block: input.block, body: input.body }, { openCount, todayCount, mentions: mentions.length });
  if (!check.ok) return fail(check.reason);

  const note = await prisma.productNote.create({
    data: {
      productId: gate.product.id,
      block: check.block,
      companyId: gate.companyId,
      authorUserId: gate.userId,
      body: check.body,
      mentions,
    },
    select: { id: true },
  });

  await notifyMentions({
    userIds: mentions,
    companyId: gate.companyId,
    productId: gate.product.id,
    productName: gate.product.name,
    body: check.body,
  });

  touch(gate.companyId, gate.product.id);
  return { ok: true as const, id: note.id, mentioned: mentions.length };
}

export async function resolveProductNote(input: { companyId: string; productId: string; noteId: string }) {
  const gate = await workspaceGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  if (!gate.live) return fail("company_unavailable");

  const note = await prisma.productNote.findFirst({
    where: { id: input.noteId, productId: gate.product.id },
    select: { id: true, authorUserId: true, companyId: true, resolvedAt: true },
  });
  if (!note) return fail("not_found");
  if (!canResolveNote(note, { userId: gate.userId, stewardEditor: gate.stewardEditor })) return fail("forbidden");

  // Условное обновление: два нажатия подряд не перепишут автора закрытия.
  const done = await prisma.productNote.updateMany({
    where: { id: note.id, resolvedAt: null },
    data: { resolvedAt: new Date(), resolvedById: gate.userId },
  });
  if (done.count === 0) return fail("already_resolved");
  touch(gate.companyId, gate.product.id);
  return { ok: true as const };
}

export async function reopenProductNote(input: { companyId: string; productId: string; noteId: string }) {
  const gate = await workspaceGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  if (!gate.live) return fail("company_unavailable");

  const note = await prisma.productNote.findFirst({
    where: { id: input.noteId, productId: gate.product.id },
    select: { id: true, authorUserId: true, companyId: true, resolvedAt: true },
  });
  if (!note) return fail("not_found");
  if (!canReopenNote(note, { userId: gate.userId, stewardEditor: gate.stewardEditor })) return fail("forbidden");

  await prisma.productNote.updateMany({
    where: { id: note.id, resolvedAt: { not: null } },
    data: { resolvedAt: null, resolvedById: null },
  });
  touch(gate.companyId, gate.product.id);
  return { ok: true as const };
}

/**
 * Весть тем, кого позвали: теми же каналами, что приглашение в команду, и **на языке
 * кабинета получателя**, а не страницы автора (прецеденты BP, BQ, AO). Сбой вести заметку
 * не роняет: слова дороже письма о них.
 */
async function notifyMentions(input: {
  userIds: readonly string[];
  companyId: string;
  productId: string;
  productName: string;
  body: string;
}): Promise<void> {
  if (input.userIds.length === 0) return;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: [...input.userIds] } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/products/${input.productId}/workspace`;
      const vars = { product: input.productName };
      const subject = await rawMessage(locale, "notify.productNote.mentioned.subject", vars);
      const body = await rawMessage(locale, "notify.productNote.mentioned.body", vars);
      await notifyUser({ source: "market",
        userId: user.id,
        subject,
        text: [body, input.body, url].join("\n\n"),
        url,
      });
    }
  } catch (error) {
    console.error("product_note_notify_failed", input.productId, error);
  }
}
