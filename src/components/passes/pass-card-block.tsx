import { getTranslations } from "next-intl/server";
import { PassCard } from "@/components/passes/pass-card";
import type { PassCard as PassCardData } from "@/lib/passes/read";
import { AUTO_REVERT_REASONS } from "@/lib/passes/rules";

/**
 * Карточка-пропуск с подписями: одна сборка на все поверхности — кабинет покупателя,
 * кабинет продавца и страница-предъявитель по QR. Вторая сборка одной карточки в этом
 * проекте уже расходилась с первой (живой прогон BX).
 */
export async function PassCardBlock({
  pass,
  locale,
  qrText,
}: {
  pass: PassCardData;
  locale: string;
  qrText: string | null;
}) {
  const t = await getTranslations("passes");
  return (
    <PassCard
      pass={pass}
      locale={locale}
      qrText={qrText}
      brand={pass.brand}
      labels={{
        state: t(`state.${pass.state}`),
        holder: t("card.holder"),
        period: t("card.period"),
        visits: t("card.visits"),
        visitsValue: visitsValue(pass, t),
        number: t("card.number"),
        qrHint: t("card.qrHint"),
        appliesTo: t("card.appliesTo"),
        noPeriod: t("card.noPeriod"),
      }}
    />
  );
}

type T = Awaited<ReturnType<typeof getTranslations<"passes">>>;

/**
 * Причина отмены посещения словами. Автоматические отмены (сняли запись, продавец снял
 * занятие) пишутся **кодом** — он один на все языки и неизменяем в базе, — а на экран
 * идёт перевод: живой прогон DJ поймал на экране «Причина: booking_cancelled».
 * Причина, набранная сотрудником руками, показывается как есть.
 */
export function revertReasonLabel(reason: string, t: T): string {
  return (AUTO_REVERT_REASONS as readonly string[]).includes(reason)
    ? t(`history.auto.${reason}` as "history.auto.booking_cancelled")
    : reason;
}

/**
 * Остаток словами. У безлимита остатка нет вовсе — печатать «0 осталось» было бы ложью
 * (правило BD о `levelFor(null)`), поэтому там стоит «без ограничения» и число
 * состоявшихся посещений.
 */
export function visitsValue(pass: PassCardData, t: T): string {
  if (pass.totalVisits === null) return t("card.unlimitedUsed", { used: pass.usedVisits });
  return t("card.visitsOf", { left: pass.visitsLeft ?? 0, total: pass.totalVisits });
}
