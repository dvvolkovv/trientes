import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ADMIN_TAB, adminChoiceLook } from "@/lib/admin-ui";

/** Три экрана одного раздела: сводка с правилами, реестр чеков, клиенты. */
export async function LoyaltyTabs({
  locale,
  active,
}: {
  locale: string;
  active: "overview" | "receipts" | "clients";
}) {
  const t = await getTranslations("admin.loyalty.tabs");
  const items = [
    { key: "overview" as const, href: `/${locale}/admin/loyalty` },
    { key: "receipts" as const, href: `/${locale}/admin/loyalty/receipts` },
    { key: "clients" as const, href: `/${locale}/admin/loyalty/clients` },
  ];
  return (
    <nav className="flex flex-wrap gap-2">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          aria-current={i.key === active ? "page" : undefined}
          className={`${ADMIN_TAB} ${adminChoiceLook(null, i.key === active).className}`}
        >
          {t(i.key)}
        </Link>
      ))}
    </nav>
  );
}
