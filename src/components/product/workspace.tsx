"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { createTask } from "@/app/actions/company-tasks";
import { addProductNote, reopenProductNote, resolveProductNote } from "@/app/actions/product-notes";
import { NOTE_CHARS, PRESET_BLOCK, TASK_PRESETS, type TaskPreset } from "@/lib/products/notes";

export type NoteCard = {
  id: string;
  block: string;
  body: string;
  companyName: string;
  authorName: string;
  mentions: number;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
  canResolve: boolean;
  canReopen: boolean;
};

export type BlockCard = {
  block: string;
  level: 1 | 2 | 3;
  missing: string[];
  done: boolean;
  notes: NoteCard[];
  /** Заготовка задачи, которая чинит именно этот блок; `null` — заготовки нет. */
  preset: TaskPreset | null;
};

const FIELD = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";

/**
 * Блоки паспорта с полнотой и заметками (ТЗ WPP 6.1), слайс FF.
 *
 * Полнота — раскладка уже посчитанного `passportLevel` по блокам (процентов не считаем:
 * уровень обязан отвечать «что дальше», разбор DG). Заметка привязана к блоку: поля правит
 * форма, а спорят о них блоком, и у блока уже есть подписи на двенадцати языках.
 */
export function PassportBlocks({
  companyId,
  productId,
  blocks,
  canPost,
  canSetTasks,
  people,
}: {
  companyId: string;
  productId: string;
  blocks: BlockCard[];
  canPost: boolean;
  canSetTasks: boolean;
  people: string[];
}) {
  const t = useTranslations("cabinetProducts.workspace");
  const tb = useTranslations("cabinetProducts.blocks");
  // Подписи недостающего и полей шаблона живут в `products.*` с слайса DG — второй
  // словарь тех же слов разошёлся бы с первым (болезнь BQ, урок BX).
  const tp = useTranslations("products");

  return (
    <div className="space-y-3">
      {blocks.map((card) => (
        <BlockRow
          key={card.block}
          companyId={companyId}
          productId={productId}
          card={card}
          canPost={canPost}
          canSetTasks={canSetTasks}
          people={people}
          label={tb(card.block)}
          t={t}
          tp={tp}
        />
      ))}
    </div>
  );
}

type Dict = ReturnType<typeof useTranslations>;

function BlockRow({
  companyId,
  productId,
  card,
  canPost,
  canSetTasks,
  people,
  label,
  t,
  tp,
}: {
  companyId: string;
  productId: string;
  card: BlockCard;
  canPost: boolean;
  canSetTasks: boolean;
  people: string[];
  label: string;
  t: Dict;
  tp: Dict;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const live = card.notes.filter((n) => !n.resolvedAt);
  const closed = card.notes.filter((n) => n.resolvedAt);

  function post() {
    setError(null);
    start(async () => {
      const res = await addProductNote({ companyId, productId, block: card.block, body });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setBody("");
      setOpen(false);
      router.refresh();
    });
  }

  function mark(noteId: string, resolve: boolean) {
    setError(null);
    start(async () => {
      const res = resolve
        ? await resolveProductNote({ companyId, productId, noteId })
        : await reopenProductNote({ companyId, productId, noteId });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      router.refresh();
    });
  }

  return (
    <section className="rounded-lg border border-hairline p-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{label}</h3>
        {/* «L2» — обозначение ступени, а не слово: печатается литералом, как в
            указателе уровня DG, иначе прогон переводов делает из него «У2». */}
        <span className="text-[12px] text-muted">{`L${card.level}`}</span>
        {card.done ? (
          <span className="text-[12px] font-semibold text-green-600 dark:text-green-400">{t("blockDone")}</span>
        ) : (
          <span className="text-[12px] font-semibold text-accent">
            {t("blockMissingCount", { count: card.missing.length })}
          </span>
        )}
      </div>

      {card.missing.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[13px] text-muted">
          {card.missing.map((code) => (
            <li key={code}>· {missingLabel(code, tp)}</li>
          ))}
        </ul>
      ) : null}

      {live.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {live.map((note) => (
            <li key={note.id} className="rounded-md bg-muted/10 p-2 text-[13px]">
              <p className="whitespace-pre-wrap break-words">{note.body}</p>
              <p className="mt-1 text-[12px] text-muted">
                {note.authorName} · {note.companyName} · {note.createdAt}
              </p>
              {note.canResolve ? (
                <button
                  type="button"
                  onClick={() => mark(note.id, true)}
                  disabled={pending}
                  className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                >
                  {t("noteResolve")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {closed.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] text-muted">
            {t("notesClosed", { count: closed.length })}
          </summary>
          <ul className="mt-2 space-y-2">
            {closed.map((note) => (
              <li key={note.id} className="rounded-md border border-hairline p-2 text-[13px] text-muted">
                <p className="whitespace-pre-wrap break-words line-through">{note.body}</p>
                <p className="mt-1 text-[12px]">
                  {note.authorName} · {note.createdAt} ·{" "}
                  {t("noteResolvedBy", { who: note.resolvedByName ?? "—" })}
                </p>
                {note.canReopen ? (
                  <button
                    type="button"
                    onClick={() => mark(note.id, false)}
                    disabled={pending}
                    className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                  >
                    {t("noteReopen")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {canPost ? (
        open ? (
          <div className="mt-3 space-y-2">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={NOTE_CHARS}
              rows={3}
              className={FIELD}
              placeholder={t("notePlaceholder")}
            />
            {people.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {people.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setBody((v) => `${v}${v && !v.endsWith(" ") ? " " : ""}@${name} `)}
                    className="rounded-full border border-hairline px-2 py-1 text-[12px]"
                  >
                    @{name}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={post} disabled={pending || !body.trim()} className={ADMIN_BUTTON}>
                {t("noteSend")}
              </button>
              <button type="button" onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
                {t("noteCancel")}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setOpen(true)} className={ADMIN_BUTTON_SECONDARY}>
              {t("noteOpen")}
            </button>
            {canSetTasks && card.preset ? (
              <TaskPresetButton
                companyId={companyId}
                productId={productId}
                preset={card.preset}
                label={t("presetTask", { what: t(`preset.${card.preset}`) })}
              />
            ) : null}
          </div>
        )
      ) : null}

      {error ? <p className="mt-2 text-[13px] font-semibold text-red-500">{errorLabel(error, t)}</p> : null}
    </section>
  );
}

/**
 * Заготовка задачи (ТЗ 6.1: «заполнить состав», «загрузить сертификат»). Зовёт **то же**
 * действие, что доска BF, с закреплённым паспортом: вторая дверь к той же записи означала
 * бы двух авторов (правило BI). Заголовок потом правится на самой задаче.
 */
function TaskPresetButton({
  companyId,
  productId,
  preset,
  label,
}: {
  companyId: string;
  productId: string;
  preset: TaskPreset;
  label: string;
}) {
  const t = useTranslations("cabinetProducts.workspace");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const title = t(`preset.${preset}`);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={ADMIN_BUTTON_SECONDARY}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await createTask(companyId, {
              title,
              details: null,
              priority: "NORMAL",
              dueDate: null,
              assigneeId: null,
              pointId: null,
              productId,
              warehouseId: null,
            });
            if (!res.ok) {
              setError(res.reason);
              return;
            }
            router.refresh();
          })
        }
      >
        {label}
      </button>
      {error ? <span className="text-[13px] font-semibold text-red-500">{error}</span> : null}
    </>
  );
}

/**
 * Подпись недостающего — теми же словами, что указатель уровня (DG): `products.attr.*` у
 * поля шаблона и `products.levelMissing.*` у остального. Живой прогон поймал, что поле
 * шаблона печаталось **кодом** (`netWeight`) — та же болезнь «ключ на экране», что в DG и DJ.
 */
function missingLabel(code: string, tp: Dict): string {
  if (code.startsWith("attr:")) return tp(`attr.${code.slice(5)}`);
  return tp(`levelMissing.${code}`);
}

function errorLabel(reason: string, t: Dict): string {
  const known = [
    "block_invalid",
    "body_required",
    "body_too_long",
    "body_has_link",
    "too_many_mentions",
    "open_limit",
    "daily_limit",
  ];
  // Незнакомый код показываем как есть: молчание хуже непонятного слова (правило BG).
  return known.includes(reason) ? t(`errors.${reason}`) : reason;
}
