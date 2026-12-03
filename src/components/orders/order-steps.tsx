"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  acceptOrder,
  cancelOrder,
  declineOrder,
  declineQuote,
  issueAct,
  issueQuote,
  rateOrder,
  saveSurvey,
  signAct,
  signQuote,
  type OrderResult,
} from "@/app/actions/service-orders";
import {
  ORDER_CURRENCIES,
  ORDER_NOTES_CHARS,
  ORDER_QUOTE_LINES,
  ORDER_REVIEW_CHARS,
  ORDER_UNITS,
  type QuoteLineInput,
} from "@/lib/orders/rules";
import { ORDER_MEDIA_PER_DOC, type OrderMediaKind } from "@/lib/orders/media-kinds";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";

const FIELD = "w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base";
const SMALL_LABEL = "block text-[12.5px] font-semibold text-muted";

/**
 * Шаги заказа услуги на экране (слайс DE).
 *
 * Какие кнопки рисовать, решает **то же правило**, что пускает само действие
 * (`canAct`): флаги приходят с сервера в `can`, второй копии правила в браузере
 * нет (решение BF о переходах задачи). Поэтому здесь только формы и слова.
 *
 * Денег в слайсе нет, и каждая подпись говорит это прямо: смета подписывается,
 * но сумма не блокируется; акт подписывается, но списания нет.
 */
function useStep() {
  const router = useRouter();
  const te = useTranslations("serviceOrder.err");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function run(fn: () => Promise<OrderResult>, after?: () => void) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (res.ok) {
        after?.();
        router.refresh();
      } else {
        setErr(te(res.reason));
      }
    });
  }
  return { err, pending, run, setErr };
}

function Err({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="mt-2 text-[12.5px] font-semibold text-down">{text}</p>;
}

/** Подтверждение выезда или отказ (ТЗ шаг 1). */
export function OrderDecision({
  orderId,
  companies,
}: {
  orderId: string;
  /** Отметки предприятий человека: от чьего имени он берёт заказ, решает он сам. */
  companies: { id: string; name: string }[];
}) {
  const t = useTranslations("serviceOrder.actions");
  const { err, pending, run } = useStep();
  const [mode, setMode] = useState<"none" | "decline">("none");
  const [reason, setReason] = useState("");
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0]!.id : "");

  return (
    <div className="space-y-2">
      {companies.length > 1 && (
        <>
          <label className={SMALL_LABEL} htmlFor="order-company">
            {t("companyPick")}
          </label>
          <select
            id="order-company"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className={FIELD}
          >
            <option value="">{t("companySelf")}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </>
      )}
      {mode === "none" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => acceptOrder(orderId, companyId || undefined))}
            className={CARD_ACTION_PRIMARY}
          >
            {t("accept")}
          </button>
          <button type="button" disabled={pending} onClick={() => setMode("decline")} className={CARD_ACTION}>
            {t("decline")}
          </button>
        </div>
      ) : (
        <>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("reasonPlaceholder")}
            className={FIELD}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => declineOrder(orderId, reason))}
              className={CARD_ACTION_PRIMARY}
            >
              {t("declineConfirm")}
            </button>
            <button type="button" disabled={pending} onClick={() => setMode("none")} className={CARD_ACTION}>
              {t("back")}
            </button>
          </div>
        </>
      )}
      <Err text={err} />
    </div>
  );
}

/**
 * Отмена. Разрешена обеим сторонам до подписанного акта: висящий вечно заказ
 * хуже отменённого с причиной. После подтверждения выезда причина обязательна.
 */
export function OrderCancel({ orderId, needReason }: { orderId: string; needReason: boolean }) {
  const t = useTranslations("serviceOrder.actions");
  const { err, pending, run } = useStep();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  if (!open) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION}>
          {t("cancelOrder")}
        </button>
        <Err text={err} />
      </>
    );
  }
  return (
    <div className="space-y-2">
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={needReason ? t("reasonPlaceholder") : t("reasonOptional")}
        className={FIELD}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => cancelOrder(orderId, reason))}
          className={CARD_ACTION_PRIMARY}
        >
          {t("cancelConfirm")}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={CARD_ACTION}>
          {t("back")}
        </button>
      </div>
      <Err text={err} />
    </div>
  );
}

/**
 * Снимки документа. Приписываются сразу, а не по кнопке «сохранить»: форму на
 * стояке у трубы заполняют частями, и потерять уже сделанное фото хуже, чем
 * показать его до сохранения заметок.
 */
function MediaUpload({
  orderId,
  kind,
  count,
}: {
  orderId: string;
  kind: OrderMediaKind;
  count: number;
}) {
  const t = useTranslations("serviceOrder.media");
  const te = useTranslations("serviceOrder.err");
  const router = useRouter();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const left = ORDER_MEDIA_PER_DOC - count;

  async function upload(files: FileList) {
    if (files.length === 0) return;
    if (files.length > left) {
      setErr(te("too_many"));
      return;
    }
    setBusy(true);
    setErr(null);
    const form = new FormData();
    form.set("orderId", orderId);
    form.set("kind", kind);
    for (const file of Array.from(files)) form.append("file", file);
    const res = await fetch("/api/order-media/upload", { method: "POST", body: form }).catch(() => null);
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!res || !res.ok) {
      const body = res ? ((await res.json().catch(() => null)) as { error?: string } | null) : null;
      setErr(te(body?.error ?? "upload_failed"));
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-2">
      {left > 0 ? (
        <>
          <input
            ref={input}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf"
            disabled={busy}
            onChange={(e) => {
              if (e.target.files) void upload(e.target.files);
            }}
            className="w-full text-[13px]"
          />
          <p className="mt-1 text-[12px] text-muted">{busy ? t("uploading") : t("hint", { left })}</p>
        </>
      ) : (
        <p className="text-[12px] text-muted">{t("full")}</p>
      )}
      <Err text={err} />
    </div>
  );
}

/** Дефектовка (ТЗ шаг 2) и акт (шаг 5) — одна форма: заметки плюс снимки. */
export function OrderDocForm({
  orderId,
  kind,
  initialNotes,
  mediaCount,
}: {
  orderId: string;
  kind: "survey" | "act";
  initialNotes: string;
  mediaCount: number;
}) {
  const t = useTranslations(kind === "survey" ? "serviceOrder.survey" : "serviceOrder.act");
  const { err, pending, run } = useStep();
  const [notes, setNotes] = useState(initialNotes);
  const [saved, setSaved] = useState(false);

  return (
    <div className="space-y-2">
      <label className={SMALL_LABEL} htmlFor={`doc-${kind}`}>
        {t("notes")}
      </label>
      <textarea
        id={`doc-${kind}`}
        value={notes}
        rows={4}
        maxLength={ORDER_NOTES_CHARS}
        onChange={(e) => {
          setNotes(e.target.value);
          setSaved(false);
        }}
        placeholder={t("placeholder")}
        className={FIELD}
      />
      <MediaUpload orderId={orderId} kind={kind} count={mediaCount} />
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          run(() => (kind === "survey" ? saveSurvey(orderId, notes) : issueAct(orderId, notes)), () =>
            setSaved(true),
          )
        }
        className={CARD_ACTION_PRIMARY}
      >
        {t("save")}
      </button>
      {saved && <p className="text-[12.5px] font-semibold text-up">{t("saved")}</p>}
      <Err text={err} />
      <p className="text-[12px] text-muted">{t("hint")}</p>
    </div>
  );
}

const EMPTY_LINE: QuoteLineInput = { name: "", qty: "1", unit: "service", price: "" };

/**
 * Смета (ТЗ шаг 3). Итог на экране считается для глаза, а **в документ его
 * пишет сервер**: у итога подписанной бумаги должен быть один автор (правило BI).
 */
export function OrderQuoteEditor({
  orderId,
  currency,
  mode,
}: {
  orderId: string;
  currency: string;
  /**
   * Одно окно, три подписи: первая смета, замена ждущей подписи и доп. работы.
   * «Составить смету» над уже выставленной сметой — подпись-ложь (находка живого
   * прогона BF у кнопки возврата задачи).
   */
  mode: "first" | "replace" | "extra";
}) {
  const t = useTranslations("serviceOrder.quote");
  const tu = useTranslations("offers.units");
  const { err, pending, run } = useStep();
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(currency);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<QuoteLineInput[]>([{ ...EMPTY_LINE }]);

  function patch(i: number, p: Partial<QuoteLineInput>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...p } : l)));
  }

  const total = lines.reduce((acc, l) => {
    const qty = Number(l.qty.replace(",", "."));
    const price = Number(l.price.replace(",", "."));
    return acc + (Number.isFinite(qty) && Number.isFinite(price) ? qty * price : 0);
  }, 0);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION_PRIMARY}>
        {mode === "extra" ? t("openExtra") : mode === "replace" ? t("openReplace") : t("open")}
      </button>
    );
  }

  return (
    <div className="space-y-3">
      {lines.map((line, i) => (
        <div key={i} className="rounded-[14px] border border-hairline bg-card-alt p-3">
          <input
            value={line.name}
            onChange={(e) => patch(i, { name: e.target.value })}
            placeholder={t("namePlaceholder")}
            className={FIELD}
          />
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <input
              value={line.qty}
              onChange={(e) => patch(i, { qty: e.target.value })}
              placeholder={t("qty")}
              className={FIELD}
              inputMode="decimal"
            />
            <select value={line.unit} onChange={(e) => patch(i, { unit: e.target.value })} className={FIELD}>
              {ORDER_UNITS.map((u) => (
                <option key={u} value={u}>
                  {tu(u)}
                </option>
              ))}
            </select>
            <input
              value={line.price}
              onChange={(e) => patch(i, { price: e.target.value })}
              placeholder={t("price")}
              className={FIELD}
              inputMode="decimal"
            />
          </div>
          {lines.length > 1 && (
            <button
              type="button"
              onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
              className={`${CARD_ACTION} mt-2`}
            >
              {t("removeLine")}
            </button>
          )}
        </div>
      ))}
      {lines.length < ORDER_QUOTE_LINES && (
        <button
          type="button"
          onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
          className={CARD_ACTION}
        >
          {t("addLine")}
        </button>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className={SMALL_LABEL} htmlFor="quote-currency">
            {t("currency")}
          </label>
          <select id="quote-currency" value={cur} onChange={(e) => setCur(e.target.value)} className={FIELD}>
            {ORDER_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={SMALL_LABEL}>{t("total")}</span>
          <div className="num mt-1 text-[18px] font-bold">
            {total.toFixed(2)} {cur}
          </div>
        </div>
      </div>
      <textarea
        value={note}
        rows={3}
        maxLength={ORDER_NOTES_CHARS}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t("notePlaceholder")}
        className={FIELD}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => issueQuote(orderId, { currency: cur, note, lines }))}
          className={CARD_ACTION_PRIMARY}
        >
          {t("issue")}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={CARD_ACTION}>
          {t("back")}
        </button>
      </div>
      <Err text={err} />
      <p className="text-[12px] text-muted">{t("noMoneyNote")}</p>
    </div>
  );
}

/** Подпись сметы заказчиком или отказ с причиной. */
export function OrderQuoteSign({ orderId }: { orderId: string }) {
  const t = useTranslations("serviceOrder.quote");
  const ta = useTranslations("serviceOrder.actions");
  const { err, pending, run } = useStep();
  const [mode, setMode] = useState<"none" | "decline">("none");
  const [reason, setReason] = useState("");

  return (
    <div className="mt-3 space-y-2">
      {mode === "none" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => signQuote(orderId))}
            className={CARD_ACTION_PRIMARY}
          >
            {t("sign")}
          </button>
          <button type="button" disabled={pending} onClick={() => setMode("decline")} className={CARD_ACTION}>
            {t("decline")}
          </button>
        </div>
      ) : (
        <>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={ta("reasonPlaceholder")}
            className={FIELD}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => declineQuote(orderId, reason))}
              className={CARD_ACTION_PRIMARY}
            >
              {t("declineConfirm")}
            </button>
            <button type="button" disabled={pending} onClick={() => setMode("none")} className={CARD_ACTION}>
              {ta("back")}
            </button>
          </div>
        </>
      )}
      <Err text={err} />
      {/* Подпись — нажатие с отметкой времени, а не подпись кошельком: блокировки
          суммы у службы оплаты нет ни одного состояния. */}
      <p className="text-[12px] text-muted">{t("signNote")}</p>
    </div>
  );
}

/** Подпись акта заказчиком (ТЗ шаг 5). Списания нет — и это сказано словами. */
export function OrderActSign({ orderId }: { orderId: string }) {
  const t = useTranslations("serviceOrder.act");
  const { err, pending, run } = useStep();
  return (
    <div className="mt-3 space-y-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => signAct(orderId))}
        className={CARD_ACTION_PRIMARY}
      >
        {t("sign")}
      </button>
      <Err text={err} />
      <p className="text-[12px] text-muted">{t("signNote")}</p>
    </div>
  );
}

/**
 * Оценка (ТЗ шаг 6). Ставится один раз: она уже пошла в рейтинг и в спор, и
 * переставлять её значило бы переписывать начатый разбор.
 */
export function OrderRateForm({ orderId, mediaCount }: { orderId: string; mediaCount: number }) {
  const t = useTranslations("serviceOrder.rate");
  const { err, pending, run } = useStep();
  const [score, setScore] = useState("100");
  const [review, setReview] = useState("");

  return (
    <div className="space-y-2">
      <label className={SMALL_LABEL} htmlFor="rate-score">
        {t("score")}
      </label>
      <input
        id="rate-score"
        type="range"
        min={0}
        max={100}
        step={5}
        value={score}
        onChange={(e) => setScore(e.target.value)}
        className="w-full"
      />
      <div className="num text-[20px] font-bold">{score}%</div>
      <textarea
        value={review}
        rows={3}
        maxLength={ORDER_REVIEW_CHARS}
        onChange={(e) => setReview(e.target.value)}
        placeholder={t("reviewPlaceholder")}
        className={FIELD}
      />
      <MediaUpload orderId={orderId} kind="review" count={mediaCount} />
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => rateOrder(orderId, score, review))}
        className={CARD_ACTION_PRIMARY}
      >
        {t("send")}
      </button>
      <Err text={err} />
      <p className="text-[12px] text-muted">{t("passNote")}</p>
    </div>
  );
}
