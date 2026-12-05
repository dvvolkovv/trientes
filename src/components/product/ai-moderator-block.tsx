import { getTranslations, getFormatter } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { hasQueueAccess } from "@/lib/authz/guard";
import { readStoredFindings } from "@/lib/products/ai-check";
import { ProductSuspendTools } from "@/components/product/ai-moderator-tools";

/**
 * Что видит модератор очереди `products` на странице паспорта: исход ИИ-проверки и
 * замечания (слайс DQ). Нужен затем, что исход `REVIEW` публикацию **не держит** (§ 2.2
 * спеки) — звонок модератору обязан вести туда, где решение можно принять, а не в
 * пустую очередь. Дела под это не заводим (правило AT).
 *
 * Кнопка снятия — уже существующее действие надзора (`suspendProduct`, BB), и право у
 * него своё: смотреть `VIEW`, снимать `APPROVE`.
 */
export async function AiModeratorBlock({ productId }: { productId: string }) {
  const canView = await hasQueueAccess("products", "VIEW");
  if (!canView) return null;

  const [t, format, row, product] = await Promise.all([
    getTranslations("products"),
    getFormatter(),
    prisma.productAiCheck.findUnique({ where: { productId } }),
    prisma.product.findUnique({
      where: { id: productId },
      select: { suspendedAt: true, suspendReason: true },
    }),
  ]);
  if (!row && !product?.suspendedAt) return null;

  const canDecide = await hasQueueAccess("products", "APPROVE");
  const findings = row ? readStoredFindings(row.findings) : [];

  return (
    <section className="rounded-[22px] border border-amber-500/40 bg-card p-4 space-y-3">
      <h2 className="text-sm font-semibold">{t("aiModerator.title")}</h2>
      {row ? (
        <>
          <p className="text-[13px]">
            {t(`aiModerator.verdict.${row.verdict}`)}
            <span className="text-muted">
              {" · "}
              {format.dateTime(row.checkedAt, { dateStyle: "short", timeStyle: "short" })}
              {" · "}
              <span className="num">{row.model}</span>
            </span>
          </p>
          {row.note ? (
            <p className="text-[12px] text-muted">
              {t("aiModerator.note")} <span className="num">{row.note}</span>
            </p>
          ) : null}
          {findings.length > 0 ? (
            <ul className="space-y-1">
              {findings.map((f, i) => (
                <li key={`${f.field}-${i}`} className="text-[13px] border-t border-hairline pt-1">
                  <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{f.severity}</span>{" "}
                  <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{f.field}</span>
                  <span className="block">{f.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {product?.suspendedAt ? (
        <p className="text-[13px] text-red-500">
          {t("aiModerator.suspended")} {product.suspendReason ? <span className="text-muted">· {product.suspendReason}</span> : null}
        </p>
      ) : null}
      {canDecide ? <ProductSuspendTools productId={productId} suspended={Boolean(product?.suspendedAt)} /> : null}
    </section>
  );
}
