"use server";

import { auth } from "@/auth";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { searchExperts } from "@/lib/products/attestation-read";

/**
 * Поиск эксперта для просьбы (слайс FD). Своё действие, а не выборка на странице: список
 * экспертов ищут набором, и перерисовывать для этого всю страницу паспорта незачем.
 *
 * Отвечает только тому, кто вправе просить, — носителю `products: EDIT` в этом
 * предприятии: список проверенных платформой лабораторий сам по себе сведение.
 */
export async function findExperts(input: { companyId: string; query: string }) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false as const, reason: "unauth" };
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false as const, reason: "forbidden" };

  const rows = await searchExperts(input.query, input.companyId);
  return {
    ok: true as const,
    experts: rows.map((r) => ({
      id: r.id,
      name: r.displayName || r.legalName,
      kind: r.expertKind as string | null,
      scope: r.expertScope,
    })),
  };
}
