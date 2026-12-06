import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { hasQueueAccess } from "@/lib/authz/guard";
import { LifecycleTools } from "@/components/product/lifecycle-tools";

/**
 * Жизненный цикл **бесхозного** паспорта глазами модератора очереди `products`
 * (слайс DV). У вещи без хозяина производителя нет, а любой из её продавцов, объявив
 * отзыв, погасил бы торговлю остальных — поэтому объявляет платформа.
 *
 * У паспорта с хозяином блока здесь нет: там это работа хозяина в его кабинете, и вторая
 * дверь к одному решению означала бы двух авторов состояния (правило AP).
 */
export async function LifecycleModeratorBlock({ productId }: { productId: string }) {
  const canDecide = await hasQueueAccess("products", "APPROVE");
  if (!canDecide) return null;

  const [t, product] = await Promise.all([
    getTranslations("products"),
    prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        ownerCompanyId: true,
        discontinuedAt: true,
        discontinuedNote: true,
        replacedByProductId: true,
        replacedBy: { select: { slug: true, name: true } },
        recalls: {
          where: { liftedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, mode: true, scope: true, batches: true, reason: true, instruction: true },
        },
      },
    }),
  ]);
  if (!product || product.ownerCompanyId) return null;

  return (
    <section className="rounded-[22px] border border-amber-500/40 bg-card p-4">
      <h2 className="text-sm font-semibold">{t("lifecycleModerator.title")}</h2>
      <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("lifecycleModerator.hint")}</p>
      <LifecycleTools
        productId={product.id}
        companyId={null}
        discontinued={product.discontinuedAt !== null}
        discontinuedNote={product.discontinuedNote}
        replacement={product.replacedBy}
        recall={product.recalls[0] ?? null}
        actor="MODERATOR"
      />
    </section>
  );
}
