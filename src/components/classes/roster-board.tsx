"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations, useFormatter } from "next-intl";
import { PersonAvatar } from "@/components/common/person-avatar";
import { LineIcon } from "@/components/icons/line-icon";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_BUTTON_QUIET, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import type { RosterRow } from "@/lib/classes/roster-view";
import { PRO_BODY_CHARS } from "@/lib/specialists/messages";
import { markClassAttendanceBulk, remindClassStudents, requestStudentContacts } from "@/app/actions/class-roster";
import { writeToClassGroup, writeToClassStudent } from "@/app/actions/specialist-messages";
import { HomeworkForm } from "@/components/classes/homework-form";
import {
  markClassAttendance,
  acceptClassCash,
  setStudentNote,
  clearStudentNote,
  setClassPraise,
  clearClassPraise,
} from "@/app/actions/classes";
import { PRAISE_NOTE_CHARS } from "@/lib/classes/praise";

/**
 * Рабочий лист группы занятия (слайс GZ) по макету, согласованному 18.12.2026.
 *
 * Два экрана смены: «Отметка» у двери и «Связь» отдельно. Карточка человека — аватар,
 * имя (по согласию), чипы о нём; нажатие открывает его целиком, кнопка «Выбрать»
 * включает работу пачкой.
 *
 * Все правила считает сервер и отдаёт готовыми строками (`RosterRow`): второй автор
 * правил в браузере разошёлся бы с первым (правило BI).
 */
type Tab = "mark" | "talk";
type Layout = "rows" | "tiles";
const LAYOUT_KEY = "trn.roster.layout";

const RING: Record<RosterRow["status"], string | null> = {
  BOOKED: null,
  ATTENDED: "rgba(48,182,88,.75)",
  NO_SHOW: "rgba(229,92,92,.7)",
  CANCELLED: null,
};

export function RosterBoard({
  slotId,
  rows,
  groupSendBlocked,
  homeworkQuotaLeft,
  locale,
}: {
  slotId: string;
  rows: RosterRow[];
  /** Рассылка уже уходила сегодня — кнопка гаснет **со словами** (правило BG). */
  groupSendBlocked: boolean;
  /** Сколько заданий сегодня ещё можно задать по этому занятию (слайс HS). */
  homeworkQuotaLeft: number;
  locale: string;
}) {
  const t = useTranslations("cabinetClasses.roster");
  const tc = useTranslations("cabinetClasses");
  const router = useRouter();

  const [tab, setTab] = useState<Tab>("mark");
  const [layout, setLayout] = useState<Layout>("rows");
  const [picking, setPicking] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Вид списка — привычка смены, а не настройка предприятия: живёт в браузере
  // (приём отметок по пути BK). Читаем в эффекте: на сервере этого знания нет, и
  // разметка разошлась бы при гидратации (урок BY).
  useEffect(() => {
    const saved = window.localStorage.getItem(LAYOUT_KEY);
    if (saved === "tiles" || saved === "rows") setLayout(saved);
  }, []);
  function pickLayout(next: Layout) {
    setLayout(next);
    window.localStorage.setItem(LAYOUT_KEY, next);
  }

  const live = rows.filter((r) => r.status !== "CANCELLED");
  const person = open ? rows.find((r) => r.bookingId === open) ?? null : null;
  const selected = sel.filter((id) => live.some((r) => r.bookingId === id));
  // Кнопка пачки, которой нечего сделать, — обманка (правило BI): занятие ещё не
  // началось — отмечать приход рано, всем выбранным уже напоминали — напоминать некому.
  // Поэтому обе кнопки гаснут **со словами**, а не молчат (правило BG) и не отвечают
  // «отмечено: 0» уже после нажатия (найдено живым прогоном 18.12.2026).
  const picked = rows.filter((r) => selected.includes(r.bookingId));
  const canMarkAny = picked.some((r) => r.canMark);
  const canRemindAny = picked.some((r) => !r.remindedToday);

  function toggle(id: string) {
    setSel((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }
  function done(message: string | null) {
    setErr(null);
    setNote(message);
    router.refresh();
  }
  function run(fn: () => Promise<{ ok: boolean; reason?: string; note?: string }>) {
    start(async () => {
      const res = await fn();
      if (res.ok) done(res.note ?? null);
      else setErr(t(`err.${res.reason ?? "unknown"}`));
    });
  }

  function chips(r: RosterRow) {
    const out: { key: string; text: string; tone: string }[] = [];
    out.push({
      key: "visits",
      text: r.visits > 0 ? tc("visits", { count: r.visits }) : tc("firstTime"),
      tone: r.visits > 0 ? "" : "text-[#bcd9f8] border-[rgba(90,169,247,.35)]",
    });
    if (r.pay !== "none") {
      const paid = r.pay === "paid_cash" || r.pay === "paid_online" || r.pay === "pass";
      out.push({
        key: "pay",
        text: tc(`pay.staff.${r.pay}`, { amount: r.payAmount ?? "" }),
        tone: paid ? "text-[#9ae2b5] border-[rgba(48,182,88,.35)]" : "text-[#ffc9a3] border-[rgba(254,92,4,.35)]",
      });
    }
    if (r.praise) {
      out.push({ key: "praise", text: tc("praise.chip"), tone: "text-[#9ae2b5] border-[rgba(48,182,88,.35)]" });
    }
    if (r.contacts.state === "shared") {
      out.push({ key: "c", text: t("chip.contactsOpen"), tone: "text-[#9ae2b5] border-[rgba(48,182,88,.35)]" });
    } else if (r.contacts.state === "asked") {
      out.push({ key: "c", text: t("chip.contactsAsked"), tone: "" });
    }
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {out.map((c) => (
          <span
            key={c.key}
            className={`inline-flex h-[26px] items-center rounded-full border border-hairline bg-bg-tint px-2.5 text-[11.5px] text-muted ${c.tone}`}
          >
            {c.text}
          </span>
        ))}
      </div>
    );
  }

  function card(r: RosterRow) {
    const checked = sel.includes(r.bookingId);
    const common = "border border-hairline bg-card transition-colors hover:border-card-alt";
    const onClick = () => (picking ? toggle(r.bookingId) : setOpen(r.bookingId));
    if (layout === "tiles") {
      return (
        <button
          key={r.bookingId}
          type="button"
          onClick={onClick}
          className={`${common} relative flex min-w-0 flex-col items-center gap-2 rounded-[20px] p-3.5 text-center ${
            checked ? "border-accent" : ""
          }`}
        >
          <PersonAvatar image={r.image} name={r.named ? r.title : null} login={r.login} size={52} ring={RING[r.status]} />
          <span className="w-full truncate text-[13.5px] font-bold">{r.title}</span>
          {/* Состояние — словом: кольцо вокруг аватара его подсказывает, но у «записан»
              кольца нет вовсе, и читать список пришлось бы по памяти. */}
          {r.status !== "BOOKED" ? (
            <span className="text-[12px] text-muted-strong">{tc(stateKey(r))}</span>
          ) : null}
          <div className="flex justify-center">{chips(r)}</div>
          {picking ? <Check on={checked} className="absolute end-2.5 top-2.5" /> : null}
        </button>
      );
    }
    return (
      <button
        key={r.bookingId}
        type="button"
        onClick={onClick}
        className={`${common} flex w-full items-center gap-3 rounded-[20px] p-3 text-start ${checked ? "border-accent" : ""}`}
      >
        {picking ? <Check on={checked} /> : null}
        <PersonAvatar image={r.image} name={r.named ? r.title : null} login={r.login} size={52} ring={RING[r.status]} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold">{r.title}</span>
          {r.named ? <span className="num block text-[12px] text-muted">@{r.login}</span> : null}
          {chips(r)}
        </span>
        <span className="shrink-0 text-end text-[12.5px] text-muted-strong">
          {tc(stateKey(r))}
          {!picking ? <span className="ms-1.5 text-muted">›</span> : null}
        </span>
      </button>
    );
  }

  return (
    <div>
      <div className="mb-3 flex gap-1.5">
        {(["mark", "talk"] as Tab[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            aria-pressed={tab === k}
            className={`flex h-11 flex-1 items-center justify-center rounded-[14px] border text-[13.5px] font-semibold ${
              tab === k ? "border-accent bg-bg-tint text-accent" : "border-hairline bg-card text-muted"
            }`}
          >
            {t(`tab.${k}`)}
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] uppercase tracking-[0.2em] text-muted">
          {tab === "mark" ? t("headingMark") : t("headingTalk")}
        </span>
        <span className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => pickLayout("rows")}
            aria-pressed={layout === "rows"}
            className={`${ADMIN_PILL} ${adminChoiceLook(null, layout === "rows").className}`}
          >
            {t("layout.rows")}
          </button>
          <button
            type="button"
            onClick={() => pickLayout("tiles")}
            aria-pressed={layout === "tiles"}
            className={`${ADMIN_PILL} ${adminChoiceLook(null, layout === "tiles").className}`}
          >
            {t("layout.tiles")}
          </button>
          <button
            type="button"
            onClick={() => {
              setPicking((v) => !v);
              setSel([]);
            }}
            aria-pressed={picking}
            className={`${ADMIN_PILL} ${adminChoiceLook(null, picking).className}`}
          >
            {picking ? t("pickDone") : t("pick")}
          </button>
        </span>
      </div>

      {tab === "talk" ? (
        <>
          <GroupSend
            slotId={slotId}
            recipients={live.map((r) => r.bookingId)}
            blocked={groupSendBlocked}
            onDone={done}
          />
          {/* Домашнее задание (слайс HS): той же группе и той же дверью нитки, но своим
              потолком — общая квота с рассылкой означала бы «дал задание — не можешь
              предупредить о переносе». */}
          <HomeworkForm
            slotId={slotId}
            recipients={live.map((r) => r.bookingId)}
            quotaLeft={homeworkQuotaLeft}
            onDone={done}
          />
        </>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-sm text-muted">{tc("noBookings")}</p>
      ) : layout === "tiles" ? (
        <div className="grid grid-cols-2 gap-2.5">{rows.map(card)}</div>
      ) : (
        <div className="flex flex-col gap-2.5">{rows.map(card)}</div>
      )}

      {note ? <p className="mt-3 text-[12.5px] font-semibold text-up">{note}</p> : null}
      {err ? <p className="mt-3 text-[12.5px] font-semibold text-down">{err}</p> : null}

      {picking && selected.length > 0 ? (
        <div className="sticky bottom-[var(--tabbar-h)] z-20 mt-3 flex flex-col gap-2 rounded-[18px] border border-hairline bg-card p-3">
          <span className="text-[12.5px] text-muted">{t("selected", { count: selected.length })}</span>
          <GroupSend
            slotId={slotId}
            recipients={selected}
            blocked={selected.length > 1 && groupSendBlocked}
            onDone={(m) => {
              setSel([]);
              setPicking(false);
              done(m);
            }}
            compact
          />
          <HomeworkForm
            slotId={slotId}
            recipients={selected}
            quotaLeft={homeworkQuotaLeft}
            compact
            onDone={(m) => {
              setSel([]);
              setPicking(false);
              done(m);
            }}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending || !canMarkAny}
              className={canMarkAny ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON_QUIET}
              onClick={() =>
                run(async () => {
                  const res = await markClassAttendanceBulk({ slotId, bookingIds: selected, status: "ATTENDED" });
                  return res.ok
                    ? { ok: true, note: t("doneMarked", { count: res.marked, skipped: res.skipped }) }
                    : { ok: false, reason: res.reason };
                })
              }
            >
              <LineIcon name="check" className="me-2 h-4 w-4" />
              {t("bulkAttended")}
            </button>
            <button
              type="button"
              disabled={pending || !canRemindAny}
              className={canRemindAny ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON_QUIET}
              onClick={() =>
                run(async () => {
                  const res = await remindClassStudents({ slotId, bookingIds: selected });
                  return res.ok
                    ? { ok: true, note: t("doneReminded", { count: res.sent, skipped: res.skipped }) }
                    : { ok: false, reason: res.reason };
                })
              }
            >
              <LineIcon name="bell" className="me-2 h-4 w-4" />
              {t("bulkRemind")}
            </button>
          </div>
          {!canMarkAny ? <p className="text-[12px] text-muted">{t("bulkMarkBlocked")}</p> : null}
          {!canRemindAny ? <p className="text-[12px] text-muted">{t("bulkRemindBlocked")}</p> : null}
        </div>
      ) : null}

      {person ? (
        <PersonSheet
          slotId={slotId}
          row={person}
          locale={locale}
          onClose={() => setOpen(null)}
          onDone={(m) => {
            setOpen(null);
            done(m);
          }}
        />
      ) : null}
    </div>
  );
}

function Check({ on, className = "" }: { on: boolean; className?: string }) {
  return (
    <span
      className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full border-2 ${
        on ? "border-accent bg-accent text-accent-foreground" : "border-card-alt"
      } ${className}`}
    >
      {on ? <LineIcon name="check" className="h-3.5 w-3.5" /> : null}
    </span>
  );
}

/** Сообщение группе или выбранным: одно нажатие — каждому в личную переписку. */
function GroupSend({
  slotId,
  recipients,
  blocked,
  onDone,
  compact = false,
}: {
  slotId: string;
  recipients: string[];
  blocked: boolean;
  onDone: (note: string) => void;
  compact?: boolean;
}) {
  const t = useTranslations("cabinetClasses.roster");
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <div className={compact ? "" : "mb-3 rounded-[18px] border border-hairline bg-card p-3"}>
        {!compact ? <p className="mb-2 text-[12.5px] text-muted">{t("groupHint")}</p> : null}
        <button
          type="button"
          disabled={blocked || recipients.length === 0}
          onClick={() => setOpen(true)}
          className={ADMIN_BUTTON}
        >
          <LineIcon name="people" className="me-2 h-4 w-4" />
          {compact ? t("sendSelected", { count: recipients.length }) : t("sendGroup")}
        </button>
        {/* Погасшая кнопка обязана объяснять себя (правило BG). */}
        {blocked ? <p className="mt-2 text-[12px] text-muted">{t("groupBlocked")}</p> : null}
      </div>
    );
  }
  return (
    <div className={compact ? "space-y-2" : "mb-3 space-y-2 rounded-[18px] border border-hairline bg-card p-3"}>
      <textarea
        value={body}
        rows={3}
        maxLength={PRO_BODY_CHARS}
        onChange={(e) => {
          setBody(e.target.value);
          setErr(null);
        }}
        placeholder={t("groupPlaceholder")}
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await writeToClassGroup({ slotId, bookingIds: recipients, body });
              if (res.ok) {
                setOpen(false);
                setBody("");
                onDone(t("doneSent", { count: res.sent, skipped: res.skipped }));
              } else setErr(t(`err.${res.reason}`));
            })
          }
        >
          {t("send")}
        </button>
        <button type="button" disabled={pending} className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(false)}>
          {t("cancel")}
        </button>
      </div>
      {err ? <p className="text-[12.5px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}

/** Человек целиком: на телефоне во весь экран, на компьютере — панель поверх списка. */
function PersonSheet({
  slotId,
  row,
  locale,
  onClose,
  onDone,
}: {
  slotId: string;
  row: RosterRow;
  locale: string;
  onClose: () => void;
  onDone: (note: string) => void;
}) {
  const t = useTranslations("cabinetClasses.roster");
  const tc = useTranslations("cabinetClasses");
  // Подписи отметки прихода и приёма наличных живут в области `classes` с DI и FZ:
  // второй набор тех же слов разошёлся бы с первым (болезнь BQ).
  const tcl = useTranslations("classes");
  const f = useFormatter();
  const router = useRouter();
  const [body, setBody] = useState("");
  const [noteText, setNoteText] = useState(row.note ?? "");
  const [praiseText, setPraiseText] = useState("");
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function fail(reason: string) {
    setErr(t(`err.${reason}`));
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 md:items-center">
      <div className="flex h-[100dvh] w-full max-w-[520px] flex-col bg-bg md:h-[86vh] md:rounded-[24px] md:border md:border-hairline">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <span className="text-[12px] uppercase tracking-[0.18em] text-muted">{t("personTitle")}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="grid h-9 w-9 place-items-center rounded-full border border-hairline bg-card text-muted"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pb-4">
          <div className="flex flex-col items-center gap-2.5 px-4 py-5 text-center">
            <PersonAvatar image={row.image} name={row.named ? row.title : null} login={row.login} size={96} ring={RING[row.status]} />
            <p className="text-[21px] font-extrabold tracking-[-0.02em]">{row.title}</p>
            <p className="num text-[13px] text-muted">
              @{row.login}
              {row.named ? ` · ${tc("nameShared")}` : ""}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 px-4">
            <Fact big={String(row.visits)} small={t("factVisits")} />
            <Fact big={tc(stateKey(row))} small={t("factState")} />
            <Fact
              big={row.byPass ? t("factPass") : (row.payAmount ?? "—")}
              small={row.byPass ? t("factPassSmall") : t("factPaySmall")}
            />
          </div>

          <Block title={t("contactsTitle")}>
            {row.contacts.state === "shared" ? (
              <>
                {row.contacts.phone ? <p className="num text-[14px]">{row.contacts.phone}</p> : null}
                {row.contacts.email ? <p className="text-[13.5px]">{row.contacts.email}</p> : null}
                <p className="mt-1.5 text-[12px] text-muted">{t("contactsShared")}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {row.contacts.phone ? (
                    <a href={`tel:${row.contacts.phone.replace(/\s/g, "")}`} className={ADMIN_BUTTON_SECONDARY}>
                      <LineIcon name="phone" className="me-2 h-4 w-4" />
                      {t("call")}
                    </a>
                  ) : null}
                  {row.contacts.email ? (
                    <a href={`mailto:${row.contacts.email}`} className={ADMIN_BUTTON_SECONDARY}>
                      <LineIcon name="mail" className="me-2 h-4 w-4" />
                      {t("mail")}
                    </a>
                  ) : null}
                </div>
              </>
            ) : row.contacts.nothingToShare ? (
              <p className="text-[12.5px] text-muted">{t("contactsNothing")}</p>
            ) : (
              <>
                {/* Слова по состоянию: ждём ответа · можно спросить снова · не открыты.
                    Прежде у ждущей просьбы кнопки не было вовсе **даже через сутки**,
                    хотя сами слова обещали «спросить снова можно завтра» (найдено живым
                    прогоном 18.12.2026) — подпись-ложь, правило AI. */}
                <p className="text-[12.5px] text-muted">
                  {row.contacts.state === "asked"
                    ? row.contacts.canAsk
                      ? t("contactsAskedAgain")
                      : t("contactsAsked")
                    : t("contactsNone")}
                </p>
                {row.contacts.canAsk ? (
                  <button
                    type="button"
                    disabled={pending}
                    className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                    onClick={() =>
                      start(async () => {
                        const res = await requestStudentContacts({ slotId, studentUserId: row.userId });
                        if (res.ok) onDone(t("doneAsked"));
                        else fail(res.reason);
                      })
                    }
                  >
                    {t("askContacts")}
                  </button>
                ) : null}
              </>
            )}
          </Block>

          <Block title={t("lessonTitle")}>
            <div className="grid gap-2 sm:grid-cols-2">
              {row.canMark ? (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    className={ADMIN_BUTTON_SECONDARY}
                    onClick={() =>
                      start(async () => {
                        const res = await markClassAttendance({ bookingId: row.bookingId, status: "ATTENDED" });
                        if (res.ok) onDone(t("doneMarkedOne"));
                        else fail(res.reason);
                      })
                    }
                  >
                    <LineIcon name="check" className="me-2 h-4 w-4" />
                    {tcl("mark.attended")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    className={ADMIN_BUTTON_QUIET}
                    onClick={() =>
                      start(async () => {
                        const res = await markClassAttendance({ bookingId: row.bookingId, status: "NO_SHOW" });
                        if (res.ok) onDone(t("doneMarkedOne"));
                        else fail(res.reason);
                      })
                    }
                  >
                    {tcl("mark.noShow")}
                  </button>
                </>
              ) : null}
              {row.canCash ? (
                <button
                  type="button"
                  disabled={pending}
                  className={ADMIN_BUTTON_SECONDARY}
                  onClick={() =>
                    start(async () => {
                      const res = await acceptClassCash({ bookingId: row.bookingId });
                      if (res.ok) onDone(t("doneCash"));
                      else fail(res.reason);
                    })
                  }
                >
                  <LineIcon name="cash" className="me-2 h-4 w-4" />
                  {tcl("pay.takeCash", { amount: row.payAmount ?? "" })}
                </button>
              ) : null}
              <button
                type="button"
                disabled={pending || row.remindedToday}
                className={ADMIN_BUTTON_QUIET}
                onClick={() =>
                  start(async () => {
                    const res = await remindClassStudents({ slotId, bookingIds: [row.bookingId] });
                    if (res.ok) onDone(t("doneRemindedOne"));
                    else fail(res.reason);
                  })
                }
              >
                <LineIcon name="bell" className="me-2 h-4 w-4" />
                {t("remind")}
              </button>
            </div>
            {row.remindedToday ? <p className="mt-2 text-[12px] text-muted">{t("remindedToday")}</p> : null}
          </Block>

          {row.lastVisitAt ? (
            <Block title={t("lastVisitTitle")}>
              <p className="text-[13.5px]">
                {f.dateTime(new Date(row.lastVisitAt), { day: "numeric", month: "long", year: "numeric" })}
              </p>
            </Block>
          ) : null}

          {/* Похвала (слайс HQ): отметка преподавателя, которую видит **сам ученик**.
              Шкалы в ней нет — звёзды человеку отвергнуты решением B разбора от
              10 декабря. Хвалить можно только за посещённое занятие, поэтому у
              неотмеченного прихода кнопки нет вовсе и сказано почему (правила BI, BG). */}
          <Block title={tc("praise.heading")}>
            {row.praise ? (
              <>
                <p className="text-[13.5px] font-semibold text-up">{tc("praise.on")}</p>
                {row.praise.note ? <p className="mt-1 text-[13.5px]">{row.praise.note}</p> : null}
                <button
                  type="button"
                  disabled={pending}
                  className={`${ADMIN_BUTTON_QUIET} mt-2`}
                  onClick={() =>
                    start(async () => {
                      const res = await clearClassPraise({ bookingId: row.bookingId });
                      if (res.ok) {
                        setErr(null);
                        router.refresh();
                      } else fail(res.reason);
                    })
                  }
                >
                  {tc("praise.clear")}
                </button>
              </>
            ) : row.canPraise ? (
              <>
                <textarea
                  value={praiseText}
                  rows={2}
                  maxLength={PRAISE_NOTE_CHARS}
                  onChange={(e) => setPraiseText(e.target.value)}
                  placeholder={tc("praise.placeholder")}
                  className="w-full rounded-[13px] border border-hairline bg-bg-tint px-3 py-2 text-base"
                />
                <button
                  type="button"
                  disabled={pending}
                  className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                  onClick={() =>
                    start(async () => {
                      const res = await setClassPraise({ bookingId: row.bookingId, note: praiseText });
                      if (res.ok) {
                        setErr(null);
                        router.refresh();
                      } else fail(res.reason);
                    })
                  }
                >
                  <LineIcon name="check" className="me-2 h-4 w-4" />
                  {tc("praise.set")}
                </button>
              </>
            ) : (
              <p className="text-[12.5px] text-muted">{tc("praise.needsAttendance")}</p>
            )}
            <p className="mt-1.5 text-[12px] text-muted">{tc("praise.privacy")}</p>
          </Block>

          <Block title={tc("note.heading")}>
            <textarea
              value={noteText}
              rows={3}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={tc("note.placeholder")}
              className="w-full rounded-[13px] border border-hairline bg-bg-tint px-3 py-2 text-base"
            />
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={pending}
                className={ADMIN_BUTTON_SECONDARY}
                onClick={() =>
                  start(async () => {
                    const res = await setStudentNote({ slotId, studentUserId: row.userId, body: noteText });
                    if (res.ok) {
                      setErr(null);
                      router.refresh();
                    } else fail(res.reason);
                  })
                }
              >
                {tc("note.save")}
              </button>
              {row.note ? (
                <button
                  type="button"
                  disabled={pending}
                  className={ADMIN_BUTTON_QUIET}
                  onClick={() =>
                    start(async () => {
                      const res = await clearStudentNote({ slotId, studentUserId: row.userId });
                      if (res.ok) {
                        setNoteText("");
                        setErr(null);
                        router.refresh();
                      } else fail(res.reason);
                    })
                  }
                >
                  {tc("note.clear")}
                </button>
              ) : null}
            </div>
            <p className="mt-1.5 text-[12px] text-muted">{tc("note.privacy")}</p>
          </Block>

          {err ? <p className="px-4 text-[12.5px] font-semibold text-down">{err}</p> : null}
        </div>

        <div className="flex flex-col gap-2 border-t border-hairline px-4 py-3">
          {row.canWrite ? (
            writing ? (
              <>
                <textarea
                  value={body}
                  rows={3}
                  maxLength={PRO_BODY_CHARS}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={tc("writeStudent.placeholder")}
                  className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={pending}
                    className={ADMIN_BUTTON}
                    onClick={() =>
                      start(async () => {
                        const res = await writeToClassStudent(row.bookingId, body);
                        if (res.ok) router.push(`/${locale}/cabinet/pro-chats/${res.threadId}`);
                        else fail(res.reason);
                      })
                    }
                  >
                    {tc("writeStudent.send")}
                  </button>
                  <button type="button" disabled={pending} className={ADMIN_BUTTON_SECONDARY} onClick={() => setWriting(false)}>
                    {t("cancel")}
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className={ADMIN_BUTTON} onClick={() => setWriting(true)}>
                <LineIcon name="chat" className="me-2 h-4 w-4" />
                {t("write")}
              </button>
            )
          ) : (
            <p className="text-[12px] text-muted">{t("writeClosed")}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Подпись состояния — те же слова, что в списке: своего набора не заводим. */
function stateKey(r: RosterRow): string {
  if (r.status === "ATTENDED") return "state.attended";
  if (r.status === "NO_SHOW") return "state.noShow";
  if (r.status === "CANCELLED") return r.cancelledBySeller ? "state.cancelledBySeller" : "state.cancelled";
  return "state.booked";
}

function Fact({ big, small }: { big: string; small: string }) {
  return (
    <div className="rounded-[16px] border border-hairline bg-card px-2 py-2.5 text-center">
      <b className="block text-[17px] font-extrabold tracking-[-0.01em]">{big}</b>
      <span className="mt-0.5 block text-[11px] leading-tight text-muted">{small}</span>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-4 mt-2.5 rounded-[18px] border border-hairline bg-card p-3">
      <p className="mb-2 text-[11px] uppercase tracking-[0.16em] text-muted">{title}</p>
      {children}
    </section>
  );
}
