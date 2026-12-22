"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setCompanyModule } from "@/app/actions/company-modules";
import { ADMIN_BUTTON, saveButtonClass } from "@/lib/admin-ui";

/**
 * Включение раздела прямо со страницы справки (ТЗ аналитика: «для функций, которые
 * требуют согласия, справка показывается сама перед включением»).
 *
 * Поэтому кнопка живёт здесь, а не на экране модулей: там у таких модулей стоит
 * ссылка «Что это? →», и прочитать справку приходится до включения, а не после.
 * Выключение осталось на экране модулей — согласие нужно на включение, а не на отказ.
 *
 * Зовётся то же действие, что на экране модулей: второй двери к тому же состоянию
 * не заводим (правило BW), и права проверяет оно само (дыра BA — действие
 * вызывается прямым запросом).
 */
export function HelpEnable({
  moduleKey,
  companyId,
  ownerOfCompany,
  title,
  hint,
  enable,
  ownerOnly,
}: {
  moduleKey: string;
  companyId: string | null;
  ownerOfCompany: boolean;
  title: string;
  hint: string;
  enable: string;
  ownerOnly: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Нет номера предприятия — включать нечего: справку открыли из общего места, а не
  // из кабинета. Блока тогда нет вовсе, кнопка-обманка хуже отказа (правило BI).
  if (!companyId) return null;

  return (
    <div className="mt-6 rounded-xl border border-hairline bg-card-alt p-4">
      <div className="text-[13px] font-bold uppercase tracking-wide text-muted">{title}</div>
      <p className="mt-2 text-[14px] leading-relaxed">{hint}</p>
      {ownerOfCompany ? (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await setCompanyModule(companyId, moduleKey, true);
              if (res.ok) router.refresh();
              else setError(res.reason);
            })
          }
          className={`${saveButtonClass(!pending)} mt-3`}
        >
          {enable}
        </button>
      ) : (
        <p className="mt-3 text-[13px] font-semibold text-muted-strong">{ownerOnly}</p>
      )}
      {error ? <p className="mt-2 text-[13px] font-semibold text-danger">{error}</p> : null}
    </div>
  );
}
