"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setContactSharing } from "@/app/actions/class-roster";
import { CARD_ACTION } from "@/lib/company-card-ui";

/**
 * «Студия видит мои телефон и почту» — согласие ученика (слайс GZ, путь 2 макета).
 *
 * Согласие относится к **студии**, а не к записи, в отличие от согласия на имя (FL):
 * имя — про одно занятие, телефон — про доверие этому предприятию. Поэтому
 * переключатель один на студию, и отзыв действует сразу у всех её занятий.
 *
 * Нет ни телефона, ни почты в профиле — переключателя нет вовсе, вместо него строка со
 * ссылкой: согласие показать то, чего нет, ничего не даёт (правило BI).
 */
export function ShareContacts({
  companyId,
  companyName,
  state,
  hasContacts,
  locale,
}: {
  companyId: string;
  companyName: string;
  state: "shared" | "asked" | "none";
  hasContacts: boolean;
  locale: string;
}) {
  const t = useTranslations("classes.shareContacts");
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!hasContacts) {
    return (
      <p className="mt-2 text-[12.5px] text-muted">
        {t("noContacts")}{" "}
        <Link href={`/${locale}/cabinet/profile`} className="text-accent">
          {t("noContactsLink")}
        </Link>
      </p>
    );
  }

  const shared = state === "shared";
  return (
    <div className="mt-2">
      <p className="text-[12.5px] text-muted">
        {shared ? t("on", { company: companyName }) : state === "asked" ? t("asked", { company: companyName }) : t("off", { company: companyName })}
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await setContactSharing(companyId, !shared);
            if (res.ok) {
              setErr(null);
              router.refresh();
            } else setErr(t(`err.${res.reason}`));
          })
        }
        className={`${CARD_ACTION} mt-2`}
      >
        {shared ? t("hide") : t("show")}
      </button>
      {err ? <p className="mt-1 text-[12px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}
