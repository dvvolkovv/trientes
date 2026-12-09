import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canSeeSection, canEditSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { stewardCompanyId } from "@/lib/products/notify";
import { passportMembership } from "@/lib/products/editor-company";
import { levelInputOf } from "@/lib/products/level-input";
import { passportLevel } from "@/lib/products/level";
import { blockCompleteness } from "@/lib/products/completeness";
import { liveCount, readProductAttestations } from "@/lib/products/attestation-read";
import { readProductNotes, readPassportPeople } from "@/lib/products/notes-read";
import { canReopenNote, canResolveNote, PRESET_BLOCK, TASK_PRESETS, type TaskPreset } from "@/lib/products/notes";
import { readProductMembers } from "@/lib/products/member-read";
import { readTasks } from "@/lib/company-tasks/read";
import { PassportBlocks, type BlockCard, type NoteCard } from "@/components/product/workspace";
import { LevelMeter } from "@/components/product/level-meter";
import { isMentionable } from "@/lib/company-chat/rules";

export const dynamic = "force-dynamic";

/**
 * Рабочее пространство паспорта (ТЗ WPP 6.1), слайс FF.
 *
 * Своя страница, а не раздел формы: на форме правят поля, а здесь смотрят, чего не
 * хватает, кому поручено и что сказали соседи. Пять инструментов ТЗ сведены в одно место —
 * полнота по блокам и заметки строятся здесь, задачи читаются дверью BF, очередь
 * согласования (EE) и журнал правок показаны сводкой со ссылкой.
 *
 * Видят его те, кто в нём работает: команда стюарда и подключённый участник (правило
 * ED/EE). Чужому — 404, а не «нет права»: 404 не светит имя в крошках (правило DH).
 */
export default async function PassportWorkspacePage({
  params,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
}) {
  const { locale, id, productId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProducts.workspace");
  // Подписи статусов задач берём там, где они уже живут: вторая копия тех же слов
  // разошлась бы с первой (болезнь BQ «одна вещь двумя именами»).
  const ts = await getTranslations("cabinetTasks.statuses");
  const fmt = await getFormatter();
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      kind: true,
      category: true,
      description: true,
      usage: true,
      manufacturerName: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      attributes: true,
      photos: true,
      documents: true,
    },
  });
  if (!product) notFound();

  const stewardId = stewardCompanyId(product);
  const isSteward = stewardId === company.id;
  const membership = isSteward ? null : await passportMembership(product.id, company.id);
  if (!isSteward && !membership) notFound();

  const [attestations, notes, people, members, tasks, approvalPending, history] = await Promise.all([
    readProductAttestations(product.id),
    readProductNotes(product.id),
    readPassportPeople({ productId: product.id, stewardCompanyId: stewardId, exceptUserId: userId }),
    readProductMembers(product.id),
    readTasks(
      company.id,
      { userId, seeAll: canSeeSection(permissions, "tasks"), pointScope: [] },
      { productId: product.id },
      { take: 40 },
    ),
    prisma.productBlockChange.count({ where: { productId: product.id, status: "PENDING" } }),
    prisma.productEdit.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        field: true,
        createdAt: true,
        company: { select: { displayName: true } },
        user: { select: { username: true, name: true } },
      },
    }),
  ]);

  const level = passportLevel(levelInputOf(product, liveCount(attestations)));
  const completeness = blockCompleteness(level);
  const date = (d: Date) => fmt.dateTime(d, { dateStyle: "short", timeStyle: "short" });

  // Заметка пишется по праву `products: VIEW` (стажёр, который не может сказать «тут
  // противоречие», наблюдателем не является — разбор BP), но снятое надзором предприятие
  // разговор не продолжает.
  const live = company.status === "APPROVED" && !company.suspendedAt && !company.deletedAt;
  const canSetTasks = live && canEditSection(permissions, "tasks");
  // Гасит вопрос тот, кто правит паспорт: «снято» означает «сделано» (находка живого
  // прогона — прежде заметку чужой организации закрывал любой зритель).
  const stewardEditor = isSteward && canEditSection(permissions, "products");

  const presetByBlock = new Map<string, TaskPreset>();
  for (const preset of TASK_PRESETS) {
    if (!presetByBlock.has(PRESET_BLOCK[preset])) presetByBlock.set(PRESET_BLOCK[preset], preset);
  }

  const noteCard = (n: (typeof notes)[number]): NoteCard => ({
    id: n.id,
    block: n.block,
    body: n.body,
    companyName: n.companyName,
    authorName: n.authorName,
    mentions: n.mentions.length,
    createdAt: date(n.createdAt),
    resolvedAt: n.resolvedAt ? date(n.resolvedAt) : null,
    resolvedByName: n.resolvedByName,
    canResolve: canResolveNote(
      { authorUserId: n.authorUserId, companyId: n.companyId, resolvedAt: n.resolvedAt },
      { userId, stewardEditor },
    ),
    canReopen: canReopenNote(
      { authorUserId: n.authorUserId, companyId: n.companyId, resolvedAt: n.resolvedAt },
      { userId, stewardEditor },
    ),
  });

  const blocks: BlockCard[] = completeness.blocks.map((b) => ({
    block: b.block,
    level: b.level,
    missing: b.missing,
    done: b.done,
    notes: notes.filter((n) => n.block === b.block).map(noteCard),
    preset: presetByBlock.get(b.block) ?? null,
  }));

  const base = `/${locale}/cabinet/companies/${company.id}/products/${product.id}`;
  const openTasks = tasks.filter((task) => task.status !== "DONE" && task.status !== "CANCELLED");
  const liveMembers = members.filter((m) => m.live);
  const mentionNames = people
    .filter((p) => isMentionable(p.username))
    .map((p) => p.username as string);

  return (
    <div className={ADMIN_COLUMN}>
      <CabinetBackButton locale={locale} />
      <header className="space-y-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{product.name}</p>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        <Link href={base} className="text-sm underline">
          {t("backToPassport")}
        </Link>
      </header>

      {/* Указатель уровня — тот же компонент, что на карточке и в форме (DG): ступени,
          имя уровня и список недостающего для следующей. Второго такого блока не заводим:
          вторая сборка разошлась бы с первой (урок BX), а процентов нет намеренно —
          число не велит ничего делать. */}
      <div className="mt-6">
        <LevelMeter result={level} />
      </div>

      <section className="mt-6">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("blocksHeading")}</h2>
        <p className="mb-3 text-[13px] text-muted">{t("notesHint")}</p>
        <PassportBlocks
          companyId={company.id}
          productId={product.id}
          blocks={blocks}
          canPost={live}
          canSetTasks={canSetTasks}
          people={mentionNames}
        />
        {completeness.unassigned.length > 0 ? (
          <p className="mt-2 text-[13px] text-muted">{completeness.unassigned.join(" · ")}</p>
        ) : null}
        <p className="mt-3 text-[13px] text-muted">
          {completeness.attestation.done ? t("attestationDone") : t("attestationNone")}
        </p>
      </section>

      <section className="mt-8 rounded-lg border border-hairline p-3">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("tasksHeading")}</h2>
        {openTasks.length === 0 ? (
          <p className="text-[13px] text-muted">{t("tasksNone")}</p>
        ) : (
          <ul className="space-y-2">
            {openTasks.map((task) => (
              <li key={task.id} className="text-[13px]">
                <Link
                  href={`/${locale}/cabinet/companies/${company.id}/tasks/${task.id}`}
                  className="font-semibold underline"
                >
                  {task.title}
                </Link>
                <span className="text-muted">
                  {" · "}
                  {ts(task.status)}
                  {task.assignee ? ` · ${task.assignee.label}` : ""}
                  {task.dueAt ? ` · ${fmt.dateTime(task.dueAt, { dateStyle: "short" })}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link
          href={`/${locale}/cabinet/companies/${company.id}/tasks`}
          className="mt-3 inline-block text-[13px] underline"
        >
          {t("tasksOpen")}
        </Link>
      </section>

      <section className="mt-8 rounded-lg border border-hairline p-3">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("peopleHeading")}</h2>
        <p className="text-[13px] text-muted">
          {isSteward ? t("peopleSteward", { count: liveMembers.length }) : t("peopleMember")}
        </p>
        {/* Кто ещё подключён — дело стюарда: участнику список соседей не показываем, он
            видит только свою строку (решение ED о круге участников). */}
        {isSteward && liveMembers.length > 0 ? (
          <ul className="mt-2 space-y-1 text-[13px]">
            {liveMembers.map((m) => (
              <li key={m.id}>
                {m.companyName}
                <span className="text-muted">{` · ${m.blocks.length}`}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <Link href={base} className="mt-3 inline-block text-[13px] underline">
          {t("peopleManage")}
        </Link>
      </section>

      <section className="mt-8 rounded-lg border border-hairline p-3">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("approvalHeading")}</h2>
        <p className="text-[13px] text-muted">
          {approvalPending > 0 ? t("approvalWaiting", { count: approvalPending }) : t("approvalQuiet")}
        </p>
        <Link href={`${base}/approval`} className="mt-3 inline-block text-[13px] underline">
          {t("approvalOpen")}
        </Link>
      </section>

      <section className="mt-8 rounded-lg border border-hairline p-3">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("journalHeading")}</h2>
        {history.length === 0 ? (
          <p className="text-[13px] text-muted">{t("journalNone")}</p>
        ) : (
          <ul className="space-y-1 text-[13px]">
            {history.map((h) => (
              <li key={h.id}>
                {h.company?.displayName ?? (h.user?.username ? `@${h.user.username}` : h.user?.name ?? "—")}
                <span className="text-muted">{` · ${date(h.createdAt)}`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
