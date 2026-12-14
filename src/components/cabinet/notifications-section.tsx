import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { NotifyChannelsForm } from "@/components/cabinet/notify-channels-form";
import { NotifySettingsForm } from "@/components/cabinet/notify-settings-form";
import { formatClock } from "@/lib/notifications/rules";
import { allTimezones } from "@/lib/timezones";

/**
 * «Уведомления» в профиле (слайс GH, ТЗ § «Настройки», пункт 8): каналы,
 * дневной предел, тихие часы. Каналы переехали сюда из раздела «Оповещения» —
 * они управляют **всеми** уведомлениями проекта, а не только ценой монеты; в
 * прежнем месте осталась ссылка, двух дверей к одной настройке не держим
 * (правило BW).
 */
export async function NotificationsSection({ userId, locale }: { userId: string; locale: string }) {
  const t = await getTranslations("notifications.settings");
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      emailVerified: true,
      notifyTelegram: true,
      notifyEmail: true,
      timezone: true,
      quietFrom: true,
      quietTo: true,
      notifyDailyLimit: true,
    },
  });
  if (!user) return null;
  const telegram = await prisma.account.findFirst({
    where: { userId, provider: "telegram" },
    select: { id: true },
  });

  return (
    <section id="notifications" className="scroll-mt-24 space-y-4">
      <h2 className="text-[20px] font-bold tracking-[-0.02em] md:text-[24px]">{t("title")}</h2>
      <p className="text-[13px] text-muted">{t("intro")}</p>

      <NotifyChannelsForm
        notifyTelegram={user.notifyTelegram}
        notifyEmail={user.notifyEmail}
        hasEmail={!!user.email}
        emailVerified={!!user.emailVerified}
        hasTelegramLinked={!!telegram}
      />

      <NotifySettingsForm
        locale={locale}
        zones={allTimezones()}
        initial={{
          timezone: user.timezone ?? "",
          quietFrom: formatClock(user.quietFrom),
          quietTo: formatClock(user.quietTo),
          dailyLimit: user.notifyDailyLimit == null ? "" : String(user.notifyDailyLimit),
        }}
      />
    </section>
  );
}
