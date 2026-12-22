import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AdminBell } from "./admin-bell";
import { LineIcon } from "@/components/icons/line-icon";
import { loadViewerAccess } from "@/lib/authz/guard";
import { canAny, canOwnerOnly, type ViewerAccess } from "@/lib/authz/policy";
import { readViewerSectionColors } from "@/lib/admin-appearance";
import { sectionColorHex } from "@/lib/section-colors";
import { adminSectionLabelKey } from "@/lib/admin-sections";
import { ADMIN_TAB, ADMIN_TAB_STRIP, adminChoiceLook } from "@/lib/admin-ui";
import {
  ADMIN_GROUPS,
  ADMIN_GROUP_ICON,
  ADMIN_TABS,
  adminGroupLabelKey,
  groupOfTab,
  type AdminGroup,
  type AdminTab,
} from "@/lib/admin-tabs";

/**
 * Шапка админки: верхняя полоса — группы разделов, нижняя — разделы текущей
 * группы (слайс GX, ТЗ аналитика: «22 кнопки в шапке собрать в 5 групп»).
 *
 * Нажатие на группу ведёт в её первый доступный раздел, а не на отдельный экран
 * группы: сотрудник ходит сюда целый день, и экран-перевалка был бы нажатием без
 * содержания. Группу активного раздела даёт реестр, поэтому страницы разделов
 * по-прежнему зовут `active` своим ключом и ничего о группах не знают.
 */
function tabAllowed(tab: AdminTab, access: ViewerAccess | null, now: Date): boolean {
  if (!access) return false;
  if (tab.owner) return canOwnerOnly(access);
  if (tab.queues) return canAny(access, tab.queues, "VIEW", now);
  return true;
}

export async function AdminNav({ locale, active }: { locale: string; active: string }) {
  const t = await getTranslations("admin");
  const access = await loadViewerAccess();
  const now = new Date();
  const colors = await readViewerSectionColors();

  const allowed = ADMIN_TABS.filter((tab) => tabAllowed(tab, access, now));
  const activeGroup = groupOfTab(active);

  // Пустая группа не рисуется вовсе (правило AA): «Деньги и споры» ждёт очереди
  // споров, а кнопка без единого экрана была бы обманкой.
  const groups: { group: AdminGroup; href: string; labelKey: string }[] = [];
  for (const group of ADMIN_GROUPS) {
    const first = allowed.find((tab) => tab.group === group);
    if (!first) continue;
    const visible = allowed.filter((tab) => tab.group === group && tab.strip !== false);
    groups.push({
      group,
      href: `/${locale}/admin/${first.path}`,
      // Группа с единственным разделом подписывается его именем: полосы разделов
      // у неё нет, и имя группы прятало бы то, что за кнопкой лежит.
      labelKey: adminGroupLabelKey(group, visible.map((tab) => tab.key)),
    });
  }

  // Разделы текущей группы. Скрытые из полосы (страница уведомлений — её место
  // колокольчик) группу подсвечивают, но кнопки не получают.
  const sections = allowed.filter((tab) => tab.group === activeGroup && tab.strip !== false);

  return (
    <nav className="mb-6 md:mb-8 -mx-4 md:mx-0">
      <div className={ADMIN_TAB_STRIP}>
        {groups.map(({ group, href, labelKey }) => {
          const isActive = group === activeGroup;
          const look = adminChoiceLook(null, isActive);
          return (
            <Link
              key={group}
              href={href}
              aria-current={isActive ? "page" : undefined}
              style={look.style}
              className={`${ADMIN_TAB} gap-2 ${look.className}`}
            >
              <LineIcon name={ADMIN_GROUP_ICON[group]} className="h-4 w-4 shrink-0" />
              {t(labelKey)}
            </Link>
          );
        })}
        <AdminBell locale={locale} />
      </div>

      {sections.length > 1 ? (
        <div className={`${ADMIN_TAB_STRIP} pt-0`}>
          {sections.map((tab) => {
            const isActive = active === tab.key;
            const look = adminChoiceLook(sectionColorHex(colors, tab.key), isActive);
            return (
              <Link
                key={tab.key}
                href={`/${locale}/admin/${tab.path}`}
                aria-current={isActive ? "page" : undefined}
                style={look.style}
                className={`${ADMIN_TAB} ${look.className}`}
              >
                {t(adminSectionLabelKey(tab.key))}
              </Link>
            );
          })}
        </div>
      ) : null}
    </nav>
  );
}
