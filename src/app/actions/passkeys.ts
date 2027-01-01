"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwnAccount } from "@/lib/account/gate";
import { defaultPasskeyName, parsePasskeyName } from "@/lib/passkeys/rules";
import { finishPasskeyRegistration, startPasskeyRegistration } from "@/lib/passkeys/server";

/**
 * Ключи входа в «Безопасности» профиля (слайс LF). Калитка — своя учётная запись
 * с показанным вторым фактором, если тот заведён (`requireOwnAccount`): иначе
 * украденного сеанса хватало бы, чтобы завести свой ключ и входить им дальше.
 */

type Fail = { ok: false; reason: string };

export async function startAddPasskey(): Promise<{ ok: true; options: unknown } | Fail> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return gate;
  return startPasskeyRegistration(gate.userId);
}

export async function finishAddPasskey(response: unknown, rawName: unknown): Promise<{ ok: true } | Fail> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return gate;
  const name = parsePasskeyName(rawName) ?? defaultPasskeyName((await headers()).get("user-agent"));
  const r = await finishPasskeyRegistration(gate.userId, response, name);
  if (r.ok) revalidatePath("/[locale]/cabinet/profile", "page");
  return r;
}

export async function renamePasskey(id: string, rawName: unknown): Promise<{ ok: true } | Fail> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return gate;
  const name = parsePasskeyName(rawName);
  if (!name) return { ok: false, reason: "name_required" };
  const r = await prisma.passkey.updateMany({ where: { id, userId: gate.userId }, data: { name } });
  if (r.count !== 1) return { ok: false, reason: "not_found" };
  revalidatePath("/[locale]/cabinet/profile", "page");
  return { ok: true };
}

export async function removePasskey(id: string): Promise<{ ok: true } | Fail> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return gate;
  const r = await prisma.passkey.deleteMany({ where: { id, userId: gate.userId } });
  if (r.count !== 1) return { ok: false, reason: "not_found" };
  revalidatePath("/[locale]/cabinet/profile", "page");
  return { ok: true };
}
