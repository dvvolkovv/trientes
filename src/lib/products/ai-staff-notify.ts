/**
 * Звонок модератору по исходу ИИ-проверки паспорта (слайс DQ).
 *
 * Дела под это не заводим (правило AT: не затаскиваем в дела то, чего не было живьём) и
 * публикацию не держим — у модератора уже есть кнопка снятия паспорта (`suspendedAt`,
 * BB). Один повод на один паспорт **обновляется**, а не плодится и не молчит (приём AO и
 * DN): второй сомнительный паспорт того же продавца это новое событие, а повторная
 * публикация того же — то же самое.
 */
import { prisma } from "@/lib/prisma";
import { raiseAndNotify } from "@/lib/cases/admin-notify";
import type { AiCheckOutcome } from "@/lib/products/ai-check";

const STAFF_TAKE = 20;

export async function notifyStaffAboutAiCheck(
  productId: string,
  productName: string,
  outcome: AiCheckOutcome,
  slug?: string,
): Promise<void> {
  try {
    const lines = outcome.findings
      .filter((f) => f.severity !== "note")
      .map((f) => `${f.field}: ${f.message}`)
      .join("; ");
    const body = (
      outcome.verdict === "UNCHECKED"
        ? `AI check did not happen (${outcome.note ?? "unknown"})`
        : lines || "AI asks for a human look"
    ).slice(0, 400);

    const staff = await prisma.user.findMany({
      where: { role: { in: ["ADMIN", "OWNER", "STAFF"] } },
      select: { id: true },
      take: STAFF_TAKE,
    });
    for (const s of staff) {
      await raiseAndNotify({
        userId: s.id,
        kind: "PASSPORT_AI_REVIEW",
        subjectId: productId,
        title: productName.slice(0, 200),
        body,
        // Ведём на сам паспорт: исход и кнопка снятия стоят там, а в очереди `products`
        // этой строки нет — дела ИИ-проверка не заводит (§ 2.2 спеки).
        url: slug ? `/en/product/${slug}` : `/en/admin/queues/products`,
      });
    }
  } catch (error) {
    // Сбой звонка публикацию не отменяет: паспорт уже в облаке, а звонок — наше дело.
    console.error("[product-ai] staff notify failed:", error);
  }
}
