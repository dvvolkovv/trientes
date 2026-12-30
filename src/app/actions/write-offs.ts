"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { decideWriteOff } from "@/lib/warehouse/write-off-write";

const fail = (reason: string) => ({ ok: false as const, reason });

async function requireUser() {
  const session = await auth();
  return session?.user?.id ?? null;
}

function refresh(companyId: string, slug?: string) {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/write-offs`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/[productId]`, "page");
  if (slug) revalidatePath(`/[locale]/product/${slug}`, "page");
}

export async function decideWriteOffAction(
  companyId: string,
  writeOffId: string,
  input: { approve: boolean; note: string },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");
  const r = await decideWriteOff({ companyId, userId, gate: gate!, writeOffId, ...input });
  if (!r.ok) return r;
  refresh(companyId);
  return { ok: true as const };
}
