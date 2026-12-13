import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { checkAdmin } from "@/lib/is-admin";
import { ADMIN_TAB } from "@/lib/admin-ui";

/**
 * Колокольчик живёт в полосе закладок админки — там, где он виден на любом
 * экране. Раскрывающегося списка нет: нажатие ведёт на страницу уведомлений,
 * и это одинаково работает пальцем и мышью.
 */
export async function AdminBell({ locale }: { locale: string }) {
  const admin = await checkAdmin();
  if (!admin.ok) return null;
  const t = await getTranslations("admin.bell");
  const count = await prisma.adminNotification.count({
    where: { userId: admin.userId, readAt: null },
  });

  return (
    <Link
      href={`/${locale}/admin/notifications`}
      title={t("title")}
      className={`${ADMIN_TAB} gap-1.5 border-hairline normal-case tracking-normal hover:border-accent/60`}
    >
      🔔
      {count > 0 ? (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold text-accent-foreground">
          {count}
        </span>
      ) : null}
    </Link>
  );
}
