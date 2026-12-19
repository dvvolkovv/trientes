"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  acceptTerminationByCompany,
  acknowledgeTerminationNotice,
  declineEmploymentContract,
  sendEmploymentContract,
  sendTerminationNotice,
  signEmploymentContract,
  signEmploymentForCompany,
  submitResignation,
  withdrawEmploymentContract,
  withdrawResignation,
  withdrawTerminationNotice,
} from "@/app/actions/employment";
import { VoiceInput } from "@/components/voice/voice-input";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { COMPANY_REASONS, PERSON_REASONS } from "@/lib/employment/rules";

const INPUT = "w-full rounded-[12px] border border-hairline bg-card px-3 py-2";

export type ActionsProps = {
  contractId: string;
  companyId: string;
  state: string;
  /** Чья сторона смотрит. Человек видит свои подписи, предприятие — свои (правило DN). */
  side: "PERSON" | "COMPANY";
  /** Владелец предприятия: только он подписывает от имени компании и шлёт уведомление. */
  isOwner: boolean;
  /** Может готовить и отправлять договор (`hiring: EDIT`). */
  canPrepare: boolean;
  companySigned: boolean;
  /** Открытое заявление или уведомление, если оно есть. */
  pendingTermination: { id: string; initiator: "PERSON" | "COMPANY"; requestedLastDay: string } | null;
  /**
   * Расставание уже идёт: заявление принято и дело ждёт последнего рабочего дня. Кнопка
   * «подать заявление» тогда не рисуется вовсе — действие её всё равно отвергает
   * (`already_live`), а кнопка-обманка хуже отказа (правило BI, живой прогон HK).
   */
  terminationUnderway: boolean;
  noticeDays: number;
};

/**
 * Действия по договору (слайс HK). Правила «кто что может» живут на сервере, здесь они
 * только рисуют кнопки: вторая копия правила разошлась бы с первой (решение BF).
 */
export function ContractActions(props: ActionsProps) {
  const t = useTranslations("employment");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [reason, setReason] = useState<string>("");
  const [comment, setComment] = useState("");
  const [lastDay, setLastDay] = useState("");

  function run(fn: () => Promise<{ ok: boolean; reason?: string; earliest?: string; minimum?: number }>) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r.ok) {
        setArmed(null);
        setForm(false);
        setComment("");
        setReason("");
        setLastDay("");
        router.refresh();
        return;
      }
      setArmed(null);
      setError(
        t(`error.${r.reason ?? "not_found"}` as "error.not_found", {
          earliest: r.earliest ?? "",
          minimum: r.minimum ?? 0,
        }),
      );
    });
  }

  const reasons = props.side === "PERSON" ? PERSON_REASONS : COMPANY_REASONS;

  return (
    <div className="mt-4">
      <div className="grid gap-2 md:grid-cols-2">
        {/* Человек: подписать или отказаться, пока договор ждёт его подписи. */}
        {props.side === "PERSON" && props.state === "SENT" ? (
          <>
            <button
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending}
              onClick={() => run(() => signEmploymentContract({ contractId: props.contractId }))}
            >
              {t("signPerson")}
            </button>
            <button
              type="button"
              className={ADMIN_BUTTON_DANGER}
              disabled={pending}
              onClick={() => {
                if (armed !== "decline") {
                  setArmed("decline");
                  return;
                }
                run(() => declineEmploymentContract({ contractId: props.contractId }));
              }}
            >
              {armed === "decline" ? t("declineAgain") : t("declinePerson")}
            </button>
          </>
        ) : null}

        {/* Предприятие: отправить черновик, отозвать неподписанный, подписать своей стороной. */}
        {props.side === "COMPANY" && props.canPrepare && props.state === "DRAFT" ? (
          <button
            type="button"
            className={ADMIN_BUTTON}
            disabled={pending}
            onClick={() => run(() => sendEmploymentContract({ companyId: props.companyId, contractId: props.contractId }))}
          >
            {t("send")}
          </button>
        ) : null}

        {props.side === "COMPANY" && props.canPrepare && (props.state === "DRAFT" || props.state === "SENT") ? (
          <button
            type="button"
            className={ADMIN_BUTTON_DANGER}
            disabled={pending}
            onClick={() => {
              if (armed !== "withdraw") {
                setArmed("withdraw");
                return;
              }
              run(() => withdrawEmploymentContract({ companyId: props.companyId, contractId: props.contractId }));
            }}
          >
            {armed === "withdraw" ? t("withdrawAgain") : t("withdraw")}
          </button>
        ) : null}

        {props.side === "COMPANY" && props.state === "ACTIVE" && !props.companySigned ? (
          props.isOwner ? (
            <button
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending}
              onClick={() => run(() => signEmploymentForCompany({ companyId: props.companyId, contractId: props.contractId }))}
            >
              {t("sign")}
            </button>
          ) : (
            <p className="text-[12.5px] text-muted md:col-span-2">{t("onlyOwnerSigns")}</p>
          )
        ) : null}

        {/* Расставание: своя кнопка у каждой стороны, и слова у них разные. */}
        {props.state === "ACTIVE" && !props.pendingTermination && !props.terminationUnderway && !form ? (
          props.side === "PERSON" ? (
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setForm(true)}>
              {t("resign")}
            </button>
          ) : props.isOwner ? (
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setForm(true)}>
              {t("noticeFromCompany")}
            </button>
          ) : null
        ) : null}

        {/* Ждущее заявление: принять, отметить получение или отозвать своё. */}
        {props.pendingTermination ? (
          <>
            {props.pendingTermination.initiator !== props.side ? (
              props.side === "COMPANY" ? (
                props.canPrepare ? (
                  <button
                    type="button"
                    className={ADMIN_BUTTON}
                    disabled={pending}
                    onClick={() =>
                      run(() =>
                        acceptTerminationByCompany({
                          companyId: props.companyId,
                          terminationId: props.pendingTermination!.id,
                          agreedLastDay: lastDay || null,
                        }),
                      )
                    }
                  >
                    {lastDay ? t("acceptWithDate") : t("accept")}
                  </button>
                ) : null
              ) : (
                <button
                  type="button"
                  className={ADMIN_BUTTON}
                  disabled={pending}
                  onClick={() =>
                    run(() => acknowledgeTerminationNotice({ terminationId: props.pendingTermination!.id }))
                  }
                >
                  {t("acknowledge")}
                </button>
              )
            ) : (
              <button
                type="button"
                className={ADMIN_BUTTON_DANGER}
                disabled={pending}
                onClick={() => {
                  if (armed !== "withdrawT") {
                    setArmed("withdrawT");
                    return;
                  }
                  run(() =>
                    props.side === "PERSON"
                      ? withdrawResignation({ terminationId: props.pendingTermination!.id })
                      : withdrawTerminationNotice({
                          companyId: props.companyId,
                          terminationId: props.pendingTermination!.id,
                        }),
                  );
                }}
              >
                {armed === "withdrawT"
                  ? t("withdrawAgain")
                  : props.side === "PERSON"
                    ? t("withdrawResignation")
                    : t("withdrawNotice")}
              </button>
            )}
          </>
        ) : null}
      </div>

      {/* Другая дата по соглашению сторон: поле рядом с принятием. */}
      {props.pendingTermination && props.pendingTermination.initiator !== props.side && props.side === "COMPANY" ? (
        <div className="mt-3">
          <label className="block text-[12.5px] font-semibold mb-1">{t("lastDayLabel")}</label>
          <input className={INPUT} type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
          <p className="text-[12px] text-muted mt-1">
            {t("requestedLastDay", { date: props.pendingTermination.requestedLastDay })}
          </p>
        </div>
      ) : null}

      {/* Заявление или уведомление: причина плиткой, комментарий словом или голосом. */}
      {form ? (
        <div className="mt-4 rounded-[16px] border border-hairline p-4">
          <label className="block text-[12.5px] font-semibold mb-2">{t("reasonLabel")}</label>
          <div className="flex flex-wrap gap-2 mb-3">
            {reasons.map((r) => (
              <button
                key={r}
                type="button"
                className={`${ADMIN_PILL} ${adminChoiceLook(null, reason === r).className}`}
                onClick={() => setReason(r)}
              >
                {r === "other" ? t("reasonOther") : t(`reason.${r}` as "reason.own_wish")}
              </button>
            ))}
          </div>

          <label className="block text-[12.5px] font-semibold mb-1">{t("commentLabel")}</label>
          <textarea className={`${INPUT} min-h-[90px]`} value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="mt-2">
            <VoiceInput value={comment} onChange={setComment} />
          </div>
          <p className="text-[12px] text-muted mt-1">{t("commentHint")}</p>

          <label className="block text-[12.5px] font-semibold mb-1 mt-3">{t("lastDayLabel")}</label>
          <input className={INPUT} type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
          <p className="text-[12px] text-muted mt-1">{t("lastDayHint")}</p>

          <div className="mt-3 grid gap-2 md:grid-cols-2">
            <button
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending || !reason}
              onClick={() =>
                run(() =>
                  props.side === "PERSON"
                    ? submitResignation({
                        contractId: props.contractId,
                        form: { reasonKey: reason, comment, lastDay },
                      })
                    : sendTerminationNotice({
                        companyId: props.companyId,
                        contractId: props.contractId,
                        form: { reasonKey: reason, comment, lastDay },
                      }),
                )
              }
            >
              {t("submit")}
            </button>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setForm(false)} disabled={pending}>
              {t("cancel")}
            </button>
          </div>
          {!reason ? <p className="text-[12px] text-muted mt-2">{t("error.reason_invalid")}</p> : null}
        </div>
      ) : null}

      {error ? <p className="text-[12.5px] text-down font-semibold mt-3">{error}</p> : null}
      <p className="text-[12px] text-muted mt-3">{t("signatureNote")}</p>
    </div>
  );
}
