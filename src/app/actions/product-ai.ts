"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany, passportMembership } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import { ensureAiCheck } from "@/lib/products/ai-check-run";
import type { AiFinding, AiVerdict } from "@/lib/products/ai-check";
import { pickLocale } from "@/lib/locales";

/**
 * Кнопка «Проверить ИИ» в редакторе паспорта (ТЗ WPP 13.1), слайс DQ.
 *
 * Проверка **ничего не правит и ничего не публикует** (ТЗ 13.3: «ИИ только предлагает») —
 * отдаёт замечания, привязанные к полям. Единственный исход, который останавливает
 * действие, — запрет, и останавливает он публикацию, а не сохранение черновика.
 */

export type AiCheckReply =
  | { ok: true; verdict: AiVerdict; findings: AiFinding[]; note: string | null; cached: boolean; usedToday: number }
  | { ok: false; reason: string };

export async function checkProductWithAi(
  companyId: string,
  productId: string,
  localeRaw?: unknown,
): Promise<AiCheckReply> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };

  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findFirst({ where: { id: productId, deletedAt: null } }),
  ]);
  if (!product) return { ok: false, reason: "not_found" };
  if (!company || !can(company.permissions, "products", "EDIT")) return { ok: false, reason: "forbidden" };
  // Правило доступа то же, что у правки: кто не вправе править паспорт, тому и проверять
  // нечего — проверка относится к полям, которых он не меняет.
  // Участник паспорта (ED) проверку зовёт: он правит содержание, по нему и проверка.
  const membership = await passportMembership(productId, company?.id ?? null);
  if (editKind(product, company, membership) === "forbidden") return { ok: false, reason: "forbidden" };

  const usedToday = await prisma.companyActionLog.count({
    where: { companyId, action: "PRODUCT_AI_CHECKED", createdAt: { gte: new Date(Date.now() - 86_400_000) } },
  });

  // Язык замечаний — язык того экрана, с которого нажали: их читает сам автор и сейчас
  // (в отличие от письма заявителю в AO, которое читают потом и в своём кабинете).
  // Негодное значение приводится к поддерживаемому — гадать за человека не надо.
  const locale = pickLocale(localeRaw);

  const { outcome, cached } = await ensureAiCheck({ product, locale, userId, usedToday });

  // В журнал пишем только настоящий вызов: отданное из кэша не стоило ничего и предел не
  // тратит. Сбой записи работу не роняет (прецедент BE).
  if (!cached) {
    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "PRODUCT_AI_CHECKED",
      subject: product.name,
      meta: { verdict: outcome.verdict, findings: outcome.findings.length, note: outcome.note },
    });
  }

  return {
    ok: true,
    verdict: outcome.verdict,
    findings: outcome.findings,
    note: outcome.note,
    cached,
    usedToday: cached ? usedToday : usedToday + 1,
  };
}
