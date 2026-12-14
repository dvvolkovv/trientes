"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  deleteSpecialistService,
  setServiceAvailableNow,
  setServiceStatus,
} from "@/app/actions/specialist-services";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TOGGLE_ON } from "@/lib/admin-ui";
import { CARD_ACTION, CARD_PANEL } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";
import { ServiceCardView } from "@/components/specialist/service-card-view";
import { MAX_SERVICES } from "@/lib/specialists/services";
import type { ServiceCard } from "@/lib/specialists/service-read";

/**
 * Свои направления в кабинете (слайс GF).
 *
 * Карточка — тот же `ServiceCardView`, что видит покупатель: человек правит то,
 * что и показывается, а не его пересказ (урок BX). Под карточкой — действия, и
 * их состав решает статус: кнопки, которую действие всё равно отвергнет, тут нет
 * (правило BI), а погасшая кнопка объясняет себя словами (правило BG).
 */
export function ServicesManager({
  locale,
  services,
  profileEnabled,
}: {
  locale: string;
  services: ServiceCard[];
  profileEnabled: boolean;
}) {
  const t = useTranslations("cabinetSpecialist");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (res.ok) router.refresh();
      else setErr(t(`err.${res.reason}`));
    });
  }

  return (
    <section className="space-y-4">
      <div className={CARD_PANEL}>
        <div className="text-[13px] font-semibold">{t("services.heading")}</div>
        <p className="mt-1 text-[12.5px] text-muted">{t("services.hint")}</p>
        {!profileEnabled && (
          <p className="mt-2 text-[12.5px] font-semibold text-muted-strong">{t("services.profileOff")}</p>
        )}
        {services.length < MAX_SERVICES ? (
          <Link href={`/${locale}/cabinet/specialist/services/new`} className={`${ADMIN_BUTTON} mt-3`}>
            {t("services.add")}
          </Link>
        ) : (
          <p className="mt-3 text-[12.5px] font-semibold text-muted-strong">
            {t("services.limit", { max: MAX_SERVICES })}
          </p>
        )}
      </div>

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}

      {services.length === 0 ? (
        <p className={`${CARD_PANEL} text-[13px] text-muted`}>{t("services.empty")}</p>
      ) : (
        services.map((s) => (
          <ServiceCardView key={s.id} locale={locale} card={s}>
            <Link href={`/${locale}/cabinet/specialist/services/${s.id}`} className={CARD_ACTION}>
              <CardIcon name="edit" />
              {t("services.edit")}
            </Link>

            {s.status === "ACTIVE" ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => setServiceStatus(s.id, "PAUSED"))}
                className={CARD_ACTION}
              >
                {t("services.pause")}
              </button>
            ) : (
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => setServiceStatus(s.id, "ACTIVE"))}
                className={ADMIN_BUTTON}
              >
                {t("services.publish")}
              </button>
            )}

            {/* «Свободен / занят» — только у открытого: у паузы и черновика он
                ничего не переключает, и кнопка была бы обманкой. */}
            {s.status === "ACTIVE" && (
              <>
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={s.availableNow}
                  onClick={() => run(() => setServiceAvailableNow(s.id, true))}
                  className={s.availableNow ? `${ADMIN_TOGGLE_ON} border-up bg-up/10` : CARD_ACTION}
                >
                  {t("services.free")}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={!s.availableNow}
                  onClick={() => run(() => setServiceAvailableNow(s.id, false))}
                  className={!s.availableNow ? `${ADMIN_TOGGLE_ON} border-down bg-down/10` : CARD_ACTION}
                >
                  {t("services.busy")}
                </button>
              </>
            )}

            {s.status !== "HIDDEN" && (
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => setServiceStatus(s.id, "HIDDEN"))}
                className={CARD_ACTION}
              >
                {t("services.hide")}
              </button>
            )}

            {/* Удаление — вторым нажатием той же кнопки (приём BT): диалог на
                телефоне это ещё один экран ради одного слова. */}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (confirmId !== s.id) {
                  setConfirmId(s.id);
                  return;
                }
                setConfirmId(null);
                run(() => deleteSpecialistService(s.id));
              }}
              className={confirmId === s.id ? ADMIN_BUTTON_SECONDARY : CARD_ACTION}
            >
              {confirmId === s.id ? t("services.deleteConfirm") : t("services.delete")}
            </button>
          </ServiceCardView>
        ))
      )}
    </section>
  );
}
