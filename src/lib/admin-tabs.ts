import type { QueueKey } from "@/lib/cases/queues";

/**
 * Закладки полосы админки. Живут отдельно от компонента, чтобы их мог прочитать
 * тест границы (компонент тянет Prisma) и страница «Вид разделов».
 *
 * Закладка рисуется, только если она доступна: сотруднику без прав на каталог
 * монет незачем видеть «Coins». Прямой переход всё равно проверяется на
 * сервере — скрытая ссылка не защита.
 */
import { adminSectionLabelKey } from "@/lib/admin-sections";
import type { LineIconName } from "@/lib/ui/line-icons";

/**
 * Группы разделов (слайс GX, ТЗ аналитика: «22 кнопки в шапке собрать в 5
 * групп»). Порядок здесь — порядок кнопок на экране.
 *
 * Пятая группа — «Деньги и споры» — с слайса IE несёт программу лояльности.
 * Очереди споров и возвратов в ней по-прежнему нет: возврата денег в проекте
 * нет вовсе (CK), а переходов в чужие админки с единым входом — тем более.
 * Пустая группа не рисуется вовсе (правило AA), и кнопка, за которой нет ни
 * одного экрана, была бы обманкой (BI).
 */
export const ADMIN_GROUPS = ["inbox", "people", "catalog", "money", "manage"] as const;
export type AdminGroup = (typeof ADMIN_GROUPS)[number];

export type AdminTab = {
  key: string;
  path: string;
  /**
   * Группа обязательна: забытый у нового раздела ключ должен ронять сборку, а
   * не показывать раздел всем молча (правило BE, приём `CompanyTileDef.module`
   * в GS).
   */
  group: AdminGroup;
  queues?: QueueKey[];
  owner?: boolean;
  /**
   * Не рисуется в полосе разделов, но группу подсвечивает. Так живёт страница
   * уведомлений: колокольчик с числом непрочитанного стоит в шапке на любом
   * экране, и вторая ссылка рядом была бы повтором одного пути (правило CV).
   */
  strip?: false;
  /** Знак группы в верхней полосе берётся у группы, а не у раздела. */
};

export const ADMIN_TABS: AdminTab[] = [
  // Входящие — главный экран: сводный список дел со своими и просроченными.
  { key: "inbox", path: "inbox", group: "inbox" },
  { key: "queues", path: "queues", group: "inbox" },
  { key: "notifications", path: "notifications", group: "inbox", strip: false },

  { key: "business", path: "business", group: "people", queues: ["companies", "points", "kyb"] },
  { key: "users", path: "users", group: "people", owner: true },

  { key: "coinCards", path: "coin-cards", group: "catalog", queues: ["coinCards"] },
  { key: "requests", path: "requests", group: "catalog", queues: ["coinRequests"] },
  { key: "coins", path: "coins", group: "catalog", owner: true },
  { key: "exchanges", path: "exchanges", group: "catalog", queues: ["exchanges"] },
  { key: "fintech", path: "fintech", group: "catalog", queues: ["fintech"] },
  // Справочник рубрик (слайс DX): управление системой, а не очередь дел.
  { key: "rubrics", path: "rubrics", group: "catalog", owner: true },
  // Страновые профили (слайс EP): тот же разбор — управление системой, не очередь дел.
  { key: "countryProfiles", path: "country-profiles", group: "catalog", owner: true },

  // Программа лояльности (слайс IE): уровни сети, реестр чеков и ставки продавцов.
  // Группа «Деньги и споры» была заведена пустой в GX и ждала первого раздела.
  { key: "loyalty", path: "loyalty", group: "money", owner: true },
  // Админка продаж Trientes Books (слайс KO): тарифы, подписки организаций, счета за период.
  { key: "books", path: "books", group: "money", owner: true },

  { key: "staff", path: "staff", group: "manage", owner: true },
  { key: "audit", path: "audit", group: "manage", owner: true },
  { key: "analytics", path: "analytics", group: "manage", owner: true },
  { key: "appearance", path: "appearance", group: "manage" },
];

/** Знак группы — имя из закрытого набора линейных знаков (слайс GU). */
export const ADMIN_GROUP_ICON: Record<AdminGroup, LineIconName> = {
  inbox: "inbox",
  people: "people",
  catalog: "box",
  money: "scales",
  manage: "gear",
};

export function tabByKey(key: string): AdminTab | null {
  return ADMIN_TABS.find((t) => t.key === key) ?? null;
}

/** Группа активного раздела. Неизвестный ключ — «Входящие»: это главный экран. */
export function groupOfTab(key: string): AdminGroup {
  return tabByKey(key)?.group ?? "inbox";
}

/** Разделы группы в порядке реестра, без скрытых из полосы. */
/**
 * Подпись кнопки группы. Группа, в которой человеку доступен ровно один раздел,
 * носит имя этого раздела.
 *
 * Полоса разделов при одном разделе не рисуется вовсе (правило DY), то есть
 * такая группа и есть кнопка к своему разделу — значит и подписана она должна
 * быть им. Иначе выходит подпись-ложь (правило AI): «Деньги и споры» обещает
 * споры, которых в проекте нет ни одной строкой (CK), а лояльность, которая за
 * этой кнопкой лежит, не называет вовсе — владелец её и не нашёл (22.12.2026).
 * Появится в группе второй раздел — имя группы вернётся само.
 */
export function adminGroupLabelKey(group: AdminGroup, visibleSectionKeys: string[]): string {
  if (visibleSectionKeys.length === 1) return adminSectionLabelKey(visibleSectionKeys[0]);
  return `groups.${group}`;
}

export function tabsOfGroup(group: AdminGroup): AdminTab[] {
  return ADMIN_TABS.filter((t) => t.group === group && t.strip !== false);
}
