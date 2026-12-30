import { getTranslations } from "next-intl/server";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import type { SaftBlock } from "@/lib/accounting/saft";

/**
 * Выгрузка SAF-T (слайс KB). Настроек нет — план счетов наш, — поэтому панель серверная:
 * описание, причина отказа тем же правилом, что у маршрута (`saftBlock`), и кнопка файла.
 */
export async function SaftPanel({
  block,
  canExport,
  exportHref,
  editHref,
}: {
  block: SaftBlock | null;
  canExport: boolean;
  exportHref: string;
  editHref: string;
}) {
  const t = await getTranslations("cabinetAccounting");
  return (
    <div className="mt-4 rounded-[12px] border border-hairline bg-card p-3">
      <h3 className="text-[13px] font-semibold">{t("saft.heading")}</h3>
      <p className="mt-1 text-[12px] leading-snug text-muted">{t("saft.hint")}</p>
      <p className="mt-2 text-[11.5px] leading-snug text-muted">{t("saft.note")}</p>
      <div className="mt-4">
        {block ? (
          <p className="rounded-[10px] border border-hairline p-2 text-[12px] leading-snug text-muted">
            {t(`saft.block.${block.reason}` as never)}
            {block.reason === "country_missing" || block.reason === "registration_missing" ? (
              <>
                {" "}
                <a className="text-accent hover:underline" href={editHref}>
                  {t("saft.editCard")}
                </a>
              </>
            ) : null}
          </p>
        ) : canExport ? (
          <a className={ADMIN_BUTTON_SECONDARY} href={exportHref}>
            {t("saft.download")}
          </a>
        ) : (
          <p className="text-[12px] text-muted">{t("export.forbidden")}</p>
        )}
      </div>
    </div>
  );
}
