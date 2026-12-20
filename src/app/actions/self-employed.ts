"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  validateAccount,
  validateDoc,
  type AccountInput,
  type DocInput,
} from "@/lib/self-employed/rules";
import {
  cancelSelfEmployedDoc,
  disableSelfEmployedAccount,
  issueSelfEmployedDoc,
  saveSelfEmployedAccount,
} from "@/lib/self-employed/write";
import { deleteSelfEmployedExpense } from "@/lib/self-employed/write";
import { selfEmployedRoot } from "@/lib/self-employed/files";

/**
 * Двери личной бухгалтерии самозанятого (слайс HM).
 *
 * Право одно и простое — **это его собственные бумаги**: ни роли, ни предприятия тут нет,
 * и поэтому калитка это сам сеанс. Счёт и чек выставляет только тот, кто вёл заказ
 * (проверка внутри `issueSelfEmployedDoc` по `specialistUserId`), а калитка «бухгалтерия
 * включена» стоит **в самом действии**: серверное действие вызывается прямым запросом
 * (дыра BA), и экран её не охраняет.
 */

type Gate = { ok: true; userId: string; accountId: string } | { ok: false; reason: "unauth" | "not_active" };

async function gate(): Promise<Gate> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };
  const account = await prisma.selfEmployedAccount.findUnique({
    where: { userId },
    select: { id: true, disabledAt: true },
  });
  if (!account || account.disabledAt) return { ok: false, reason: "not_active" };
  return { ok: true, userId, accountId: account.id };
}

export type SelfEmployedResult = { ok: true; number?: number } | { ok: false; reason: string };

/** Завести или поправить настройку. Единственная дверь, которой не нужна живая строка. */
export async function saveSelfEmployed(input: AccountInput): Promise<SelfEmployedResult> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  const parsed = validateAccount(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const res = await saveSelfEmployedAccount(userId, parsed.value);
  if (!res.ok) return res;
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function disableSelfEmployed(): Promise<SelfEmployedResult> {
  const g = await gate();
  if (!g.ok) return { ok: false, reason: g.reason };
  const res = await disableSelfEmployedAccount(g.userId);
  if (!res.ok) return res;
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function issueDoc(input: { orderId: string } & DocInput): Promise<SelfEmployedResult> {
  const g = await gate();
  if (!g.ok) return { ok: false, reason: g.reason };

  const parsed = validateDoc(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const res = await issueSelfEmployedDoc({
    userId: g.userId,
    accountId: g.accountId,
    orderId: input.orderId,
    value: parsed.value,
  });
  if (!res.ok) return res;
  revalidatePath("/", "layout");
  return { ok: true, number: res.number };
}

export async function cancelDoc(input: { docId: string; reason: string }): Promise<SelfEmployedResult> {
  const g = await gate();
  if (!g.ok) return { ok: false, reason: g.reason };
  const res = await cancelSelfEmployedDoc({
    userId: g.userId,
    accountId: g.accountId,
    docId: input.docId,
    reason: input.reason,
  });
  if (!res.ok) return res;
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Убрать расход. Файл снимаем **только под нашим корнем** и только после того, как строка
 * ушла из базы (приём CF): осиротевший файл хуже строки без файла.
 */
export async function removeExpense(input: { expenseId: string }): Promise<SelfEmployedResult> {
  const g = await gate();
  if (!g.ok) return { ok: false, reason: g.reason };
  const res = await deleteSelfEmployedExpense({ accountId: g.accountId, expenseId: input.expenseId });
  if (!res.ok) return { ok: false, reason: res.reason };
  if (res.photoName) {
    try {
      const { unlink } = await import("node:fs/promises");
      const { join } = await import("node:path");
      await unlink(join(selfEmployedRoot(), g.accountId, res.photoName));
    } catch {
      // Файла нет — строка всё равно убрана: сбой уборки работу не роняет (приём AN).
    }
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
