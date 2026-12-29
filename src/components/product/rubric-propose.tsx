"use client";

import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { proposeRubric } from "@/app/actions/rubric-proposals";
import { rubricName, type RubricNode } from "@/lib/rubrics/tree";
import { PROPOSAL_NAME_MAX, PROPOSAL_NOTE_MAX } from "@/lib/rubrics/proposals";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";

/**
 * «Нет нужной ветки — предложить» (слайс JS). Позиция при этом не ждёт: она уже стоит в
 * ближайшей ветке или общей группе каталога, и это сказано до отправки, а не после.
 *
 * Куда: под раздел — новое направление, под выбранное направление — новый вид.
 */
export function RubricPropose({
  tree,
  locale,
  companyId,
  productId,
  sectionId,
  direction,
  initialName,
}: {
  tree: RubricNode[];
  locale: string;
  companyId: string;
  productId: string | null;
  sectionId: string | null;
  direction: RubricNode | null;
  initialName?: string;
}) {
  const t = useTranslations("cabinetProducts.proposeBranch");
  const [open, setOpen] = useState(false);
  const options = useMemo(() => {
    const out: { id: string; label: string }[] = [];
    if (direction) out.push({ id: direction.id, label: t("whereKind", { name: rubricName(direction.names, locale) }) });
    for (const s of tree.filter((n) => !n.archived)) {
      out.push({ id: s.id, label: t("whereDirection", { name: rubricName(s.names, locale) }) });
    }
    return out;
  }, [tree, direction, locale, t]);
  const [parentId, setParentId] = useState(direction?.id ?? sectionId ?? options[0]?.id ?? "");
  const [name, setName] = useState(initialName ?? "");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  if (!options.length) return null;
  if (!open) {
    return (
      <button
        type="button"
        className={ADMIN_BUTTON_SECONDARY}
        onClick={() => {
          setOpen(true);
          setParentId(direction?.id ?? sectionId ?? options[0].id);
          if (initialName && !name) setName(initialName);
        }}
      >
        {t("open")}
      </button>
    );
  }

  const submit = () =>
    start(async () => {
      const r = await proposeRubric(companyId, { parentId, name, note, productId, locale });
      if (r.ok) {
        setResult({ ok: true, text: r.merged ? t("sentMerged", { count: r.supporters }) : t("sent") });
        setName("");
        setNote("");
      } else setResult({ ok: false, text: t(`error.${r.reason}`) });
    });

  return (
    <div className="space-y-3 rounded-[18px] border border-hairline bg-card p-3">
      <p className="text-[13px] font-semibold">{t("title")}</p>
      <p className="text-[12px] text-muted">{t("intro")}</p>
      <label className="block space-y-1">
        <span className="text-[12px] text-muted">{t("where")}</span>
        <select value={parentId} onChange={(e) => setParentId(e.target.value)} className={INPUT}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-[12px] text-muted">{t("name")}</span>
        <input value={name} maxLength={PROPOSAL_NAME_MAX} onChange={(e) => setName(e.target.value)} className={INPUT} />
      </label>
      <label className="block space-y-1">
        <span className="text-[12px] text-muted">{t("note")}</span>
        <textarea
          value={note}
          rows={3}
          maxLength={PROPOSAL_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          className={INPUT}
        />
      </label>
      <ul className="space-y-1 text-[12px] text-muted">
        <li>✓ {t(productId ? "keepsSelling" : "keepsSellingNew")}</li>
        <li>✓ {t("merges")}</li>
        <li>✓ {t("decision")}</li>
      </ul>
      {result ? (
        <p role="status" className={`text-[12.5px] font-semibold ${result.ok ? "text-success" : "text-danger"}`}>
          {result.text}
        </p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={ADMIN_BUTTON} disabled={pending || name.trim().length < 2} onClick={submit}>
          {t("send")}
        </button>
        <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(false)}>
          {t("close")}
        </button>
      </div>
    </div>
  );
}
