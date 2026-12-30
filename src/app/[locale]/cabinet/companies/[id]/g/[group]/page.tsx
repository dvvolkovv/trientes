import { tileLabelKey } from "@/lib/products/section-kind";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { draftDiffers, draftFromCompany, readSnapshot } from "@/lib/terms/read";
import { getViewerCompanyById, canManageMembers, canSeeSection } from "@/lib/business";
import type { TeamPermissions } from "@/lib/company-team/permissions";
import { CabinetTile, TILE_GRID } from "@/components/cabinet/cabinet-tile";
import { helpKeyForCompanyTile } from "@/lib/help/registry";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";
import { groupByKey, visibleTiles, GROUP_ICONS, tileBlocker, type CompanyTileDef } from "@/lib/cabinet/company-nav";
import { companyNavGate } from "@/lib/cabinet/nav-gate";
import { isExpertCompany } from "@/lib/products/attestation";
import { selfWorkSections } from "@/lib/cabinet/self-work";
import { NOT_DELETED } from "@/lib/soft-delete";
import { storeUnreadTotal } from "@/lib/customer-messages/read";
import { readChatUnread } from "@/lib/company-chat/read";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Страница группы разделов (слайс BM). Одна страница на все три группы: три почти
 * одинаковых файла разошлись бы, а список плиток и так живёт картой
 * `src/lib/cabinet/company-nav.ts`.
 *
 * Число на плитке — причина её завести: плитка без числа это просто большая кнопка
 * (то же решение, что в очередях AN). Считаются только видимые плитки — запрос на
 * раздел, которого человеку не видно, это работа впустую.
 */
export default async function CompanyGroupPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; group: string }>;
}) {
  const { locale, id, group: groupParam } = await params;
  setRequestLocale(locale);
  const group = groupByKey(groupParam);
  if (!group) notFound();
  const t = await getTranslations("business");
  const tModules = await getTranslations("business.modules");
  const tHelp = await getTranslations("help");
  const { userId, company, role, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const isOwner = canManageMembers(role);
  const { gate } = await companyNavGate({ company, permissions, isOwner, userId });
  const tiles = visibleTiles(group, gate);
  // Группа без ни одной доступной плитки не существует для этого человека: 404, а
  // не пустая страница — пустая читалась бы как «тут ничего нет», а дело в правах.
  if (tiles.length === 0) notFound();

  const base = `/${locale}/cabinet/companies/${company.id}`;
  const counts = await countTiles(company.id, userId, tiles, permissions);

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-6`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={base} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 flex items-center gap-2 text-[26px] font-bold tracking-[-0.03em]">
          <LineIcon name={GROUP_ICONS[group]} className="h-[26px] w-[26px] shrink-0 text-muted-strong" />
          {t(`groups.${group}`)}
        </h1>
        <p className="mt-1 text-sm text-muted">{t(`groupHint.${group}`)}</p>
      </div>

      <div className={TILE_GRID}>
        {tiles.map((tile) => {
          // Модуль включён, а зависимость не выполнена — плитка видна и говорит причину,
          // а не исчезает: исчезнувшая читается как поломка (правило BG, слайс GS).
          const blocker = tileBlocker(tile, gate);
          const blockedHint =
            blocker === "kyb"
              ? tModules("blockedKyb")
              : blocker?.startsWith("module:")
                ? tModules("blockedModule", { module: tModules(`module.${blocker.slice(7)}` as never) })
                : null;
          return (
            <CabinetTile
              key={tile.key}
              href={blockedHint ? null : `${base}/${tile.path}`}
              icon={tile.icon}
              label={t(tileLabelKey(tile.key, company.activities))}
              helpHref={`/${locale}/help/${helpKeyForCompanyTile(tile.key)}?company=${company.id}`}
              helpLabel={`${tHelp("title")} ${t(tileLabelKey(tile.key, company.activities))}`}
              value={blockedHint ? null : (counts[tile.key]?.value ?? null)}
              hint={
                blockedHint
                  ? blockedHint
                  : counts[tile.key]?.value
                    ? t(`tileUnit.${tile.key}`, { count: counts[tile.key]!.value })
                    : t("tileEmpty")
              }
              badge={blockedHint ? null : (counts[tile.key]?.badge ?? null)}
            />
          );
        })}
      </div>
    </main>
  );
}

type TileCount = { value: number; badge?: string | null };

async function countTiles(
  companyId: string,
  userId: string,
  tiles: CompanyTileDef[],
  permissions: TeamPermissions,
): Promise<Record<string, TileCount | undefined>> {
  const want = new Set(tiles.map((tile) => tile.key));
  const out: Record<string, TileCount | undefined> = {};
  const jobs: Promise<void>[] = [];

  if (want.has("points")) {
    jobs.push(
      (async () => {
        const [total, pendingCount] = await Promise.all([
          prisma.companyPoint.count({ where: { companyId, ...NOT_DELETED } }),
          prisma.companyPoint.count({ where: { companyId, status: "PENDING", ...NOT_DELETED } }),
        ]);
        out.points = { value: total, badge: pendingCount > 0 ? String(pendingCount) : null };
      })(),
    );
  }
  if (want.has("products")) {
    jobs.push(
      (async () => {
        out.products = { value: await prisma.productOffer.count({ where: { companyId } }) };
      })(),
    );
  }
  if (want.has("shopGroups")) {
    jobs.push(
      (async () => {
        out.shopGroups = { value: await prisma.shopGroup.count({ where: { companyId } }) };
      })(),
    );
  }

  if (want.has("terms")) {
    jobs.push(
      (async () => {
        // Число — действующая версия правил, значок — «есть неопубликованные правки»:
        // правка полей версию не создаёт (решение HC), и человек должен видеть, что
        // покупателю показывается пока прежний документ.
        const [last, company] = await Promise.all([
          prisma.companyTerms.findFirst({
            where: { companyId },
            orderBy: { version: "desc" },
            select: { version: true, snapshot: true },
          }),
          prisma.company.findUnique({
            where: { id: companyId },
            select: { returnDays: true, returnPolicy: true, saleTermsItems: true },
          }),
        ]);
        const draft = company ? draftFromCompany(company) : null;
        const published = last ? readSnapshot(last.snapshot) : null;
        const dirty = draft ? draftDiffers(draft, published) : false;
        out.terms = {
          value: last?.version ?? 0,
          badge: dirty ? "•" : null,
        };
      })(),
    );
  }
  if (want.has("staff")) {
    jobs.push(
      (async () => {
        // Число — договоры в силе, значок — ждущие подписи и заявления: по ним человеку
        // надо действовать (правило BV о значке у того, кто может открыть дверь).
        const [active, waiting] = await Promise.all([
          prisma.employmentContract.count({ where: { companyId, state: "ACTIVE" } }),
          prisma.employmentContract.count({
            where: {
              companyId,
              OR: [{ state: "SENT" }, { terminations: { some: { state: "SUBMITTED" } } }],
            },
          }),
        ]);
        out.staff = { value: active, badge: waiting > 0 ? String(waiting) : null };
      })(),
    );
  }
  if (want.has("timesheet")) {
    jobs.push(
      (async () => {
        // Число — люди, чей договор действует: табель считается по договору, и членство
        // без договора ставки не имеет вовсе (слайс HL).
        out.timesheet = { value: await prisma.employmentContract.count({ where: { companyId, state: "ACTIVE" } }) };
      })(),
    );
  }
  if (want.has("pricing")) {
    jobs.push(
      (async () => {
        out.pricing = { value: await prisma.cashbackRule.count({ where: { companyId } }) };
      })(),
    );
  }
  if (want.has("promos")) {
    jobs.push(
      (async () => {
        out.promos = { value: await prisma.merchantPromo.count({ where: { companyId, archivedAt: null } }) };
      })(),
    );
  }
  if (want.has("customers")) {
    jobs.push(
      (async () => {
        // Число — нитки, значок — непрочитанное **магазина**: оно на сторону, а не на
        // человека (BQ § 2.5), поэтому первый прочитавший гасит его смене.
        const [all, unread] = await Promise.all([
          prisma.customerThread.count({ where: { companyId } }),
          storeUnreadTotal(companyId),
        ]);
        out.customers = { value: all, badge: unread > 0 ? String(unread) : null };
      })(),
    );
  }
  if (want.has("attestations")) {
    jobs.push(
      (async () => {
        // Число — все обращения к нам как к эксперту, значок — ждущие ответа: подпись
        // ждут от нас, и это личное дело владельца (слайс FD).
        const [all, waiting] = await Promise.all([
          prisma.productAttestation.count({ where: { expertCompanyId: companyId } }),
          prisma.productAttestation.count({ where: { expertCompanyId: companyId, status: "REQUESTED" } }),
        ]);
        out.attestations = { value: all, badge: waiting > 0 ? String(waiting) : null };
      })(),
    );
  }
  if (want.has("classes")) {
    jobs.push(
      (async () => {
        // Число — будущие занятия, и считается оно **по тому же правилу**, по которому
        // человек увидит список: носителю права — все занятия предприятия, назначенному
        // инструктору без права — свои (слайс FI). Иначе плитка говорила бы «пока
        // ничего» человеку, у которого внутри два своих занятия (поймано живым прогоном).
        const mine = !canSeeSection(permissions, "classes");
        out.classes = {
          value: await prisma.classSlot.count({
            where: {
              companyId,
              status: "SCHEDULED",
              startsAt: { gt: new Date() },
              ...(mine ? { instructorUserId: userId } : {}),
            },
          }),
        };
      })(),
    );
  }
  if (want.has("dossiers")) {
    jobs.push(
      (async () => {
        // Число — открытые нам досье, значок — ждущие решения специалиста: это
        // две разные вещи, и «запросов 3» без «открыто 1» не говорит, есть ли
        // что читать (приём плитки точек).
        const [open, waiting] = await Promise.all([
          prisma.dossierAccess.count({ where: { companyId, status: "GRANTED" } }),
          prisma.dossierAccess.count({ where: { companyId, status: "REQUESTED" } }),
        ]);
        out.dossiers = { value: open, badge: waiting > 0 ? String(waiting) : null };
      })(),
    );
  }
  if (want.has("specialists")) {
    jobs.push(
      (async () => {
        // Число — свои предложения, значок — непрочитанные ответы: по стороне
        // предприятия (решение AO/BQ), иначе значок гас бы у смены по одному.
        const [sent, unread] = await Promise.all([
          prisma.companyOffer.count({ where: { companyId } }),
          prisma.companyOffer.count({
            where: {
              companyId,
              OR: [
                { companyReadAt: null },
                { lastMessageAt: { gt: prisma.companyOffer.fields.companyReadAt } },
              ],
            },
          }),
        ]);
        out.specialists = { value: sent, badge: unread > 0 ? String(unread) : null };
      })(),
    );
  }
  if (want.has("crm")) {
    jobs.push(
      (async () => {
        // Число — покупатели, которых мы знаем по имени входа: привязанный чек (CK).
        // Подписчиков считает плитка акций, и повторять их тут значило бы сложить
        // два разных множества в одно число.
        const buyers = await prisma.sale.groupBy({
          by: ["buyerUserId"],
          where: { companyId, status: "COMPLETED", buyerUserId: { not: null } },
        });
        out.crm = { value: buyers.length };
      })(),
    );
  }
  if (want.has("certificates")) {
    jobs.push(
      (async () => {
        // Число — живые сертификаты с остатком: это и есть долг магазина сегодня.
        const value = await prisma.giftCertificate.count({
          where: { companyId, status: "ACTIVE", balance: { gt: 0 }, expiresAt: { gt: new Date() } },
        });
        out.certificates = { value };
      })(),
    );
  }
  if (want.has("passes")) {
    jobs.push(
      (async () => {
        // Число — живые абонементы (активированные и ещё годные), значок — ждущие
        // активации: это две разные вещи, и «всего 40» не говорит, сколько пропусков
        // сейчас ходит в зал (приём плитки точек и досье).
        const now = new Date();
        const [active, waiting] = await Promise.all([
          prisma.pass.count({
            where: {
              companyId,
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
          }),
          prisma.pass.count({
            where: { companyId, status: "ISSUED", activationExpiresAt: { gt: now } },
          }),
        ]);
        out.passes = { value: active, badge: waiting > 0 ? String(waiting) : null };
      })(),
    );
  }
  if (want.has("sales")) {
    jobs.push(
      (async () => {
        // Число — чеки за сутки: «всего за всё время» на плитке кассы не говорит ничего
        // о сегодняшней работе, а именно её открывают утром.
        const since = new Date();
        since.setUTCHours(0, 0, 0, 0);
        out.sales = {
          value: await prisma.sale.count({ where: { companyId, status: "COMPLETED", createdAt: { gte: since } } }),
        };
      })(),
    );
  }
  if (want.has("returns")) {
    jobs.push(
      (async () => {
        // Число — заявки, ждущие ответа: у них бежит срок, и именно они требуют работы
        // сегодня (приём плитки кассы). Отвеченные в значок не идут.
        const { countReturnsAwaitingSeller } = await import("@/lib/returns/read");
        const waiting = await countReturnsAwaitingSeller(companyId);
        out.returns = { value: waiting, badge: waiting > 0 ? String(waiting) : null };
      })(),
    );
  }
  if (want.has("reports")) {
    jobs.push(
      (async () => {
        // Число — исполненные чеки за 30 дней: отчётность читают месяцем, а не днём,
        // и это ровно тот период, который открывается на странице по умолчанию.
        const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
        out.reports = {
          value: await prisma.sale.count({
            where: { companyId, status: "COMPLETED", createdAt: { gte: since } },
          }),
        };
      })(),
    );
  }
  if (want.has("accounting")) {
    jobs.push(
      (async () => {
        // Число — первичные документы за 30 дней: чеки, движения склада и операции
        // криптоучёта. Журнал читают месяцем, как и отчётность рядом.
        const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
        const [sales, moves, ops] = await Promise.all([
          prisma.sale.count({ where: { companyId, createdAt: { gte: since } } }),
          prisma.stockMovement.count({ where: { companyId, createdAt: { gte: since } } }),
          prisma.companyCryptoOperation.count({ where: { companyId, happenedAt: { gte: since } } }),
        ]);
        out.accounting = { value: sales + moves + ops };
      })(),
    );
  }
  if (want.has("warehouses")) {
    jobs.push(
      (async () => {
        out.warehouses = { value: await prisma.warehouse.count({ where: { companyId, archivedAt: null } }) };
      })(),
    );
  }
  if (want.has("supply")) {
    jobs.push(
      (async () => {
        out.supply = {
          value: await prisma.supplyOrder.count({
            where: { companyId, status: { notIn: ["RECEIVED", "CANCELLED"] } },
          }),
        };
      })(),
    );
  }
  if (want.has("team")) {
    jobs.push(
      (async () => {
        out.team = { value: await prisma.companyMember.count({ where: { companyId } }) };
      })(),
    );
  }
  if (want.has("tasks")) {
    jobs.push(
      (async () => {
        // Своих задач у члена без права на раздел может быть сколько угодно, и число
        // на плитке должно говорить про него, а не про предприятие.
        const open = { notIn: ["DONE", "CANCELLED"] as ("DONE" | "CANCELLED")[] };
        const [mine, all] = await Promise.all([
          prisma.companyTask.count({ where: { companyId, assigneeId: userId, status: open } }),
          prisma.companyTask.count({ where: { companyId, status: open } }),
        ]);
        out.tasks = { value: all, badge: mine > 0 ? String(mine) : null };
      })(),
    );
  }
  if (want.has("chat")) {
    jobs.push(
      (async () => {
        // Число — весь разговор, значок — непрочитанное **этого** человека: оно личное,
        // а не на смену, как в делах комплайнса (спека BP, § 2.3).
        const [all, unread] = await Promise.all([
          prisma.companyChatMessage.count({ where: { companyId, deletedAt: null } }),
          readChatUnread(companyId, userId),
        ]);
        out.chat = { value: all, badge: unread > 0 ? String(unread) : null };
      })(),
    );
  }
  if (want.has("automation")) {
    jobs.push(
      (async () => {
        // Число на плитке — включённые правила: выключенное правило ничего не делает, и
        // считать его как работающее значило бы соврать числом.
        out.automation = { value: await prisma.companyRule.count({ where: { companyId, enabled: true } }) };
      })(),
    );
  }

  if (want.has("journal")) {
    jobs.push(
      (async () => {
        out.journal = { value: await prisma.companyActionLog.count({ where: { companyId } }) };
      })(),
    );
  }

  await Promise.all(jobs);
  return out;
}
