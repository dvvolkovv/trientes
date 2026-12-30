"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ADMIN_BUTTON_DANGER,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_PILL,
  ADMIN_TILE_CHOICE,
  adminChoiceLook,
  saveButtonClass,
} from "@/lib/admin-ui";
import {
  SHOP_GROUP_NAME_MAX,
  groupMembers,
  readShopGroupRule,
  validateShopGroup,
  type GroupFacts,
  type ShopGroupInput,
} from "@/lib/shop-groups/rules";
import { deleteShopGroup, moveShopGroup, saveShopGroup } from "@/app/actions/shop-groups";
import { useCountryName } from "@/components/common/country-names";
import { LineIcon } from "@/components/icons/line-icon";

export type ManagerOffer = GroupFacts & { name: string; unit: string };
export type ManagerGroup = {
  id: string;
  name: string;
  kind: "MANUAL" | "RULE";
  rule: unknown;
  productIds: string[];
};

const INPUT = "w-full rounded-[12px] border border-hairline bg-card px-3 py-2";

type Draft = {
  name: string;
  kind: "MANUAL" | "RULE";
  priceMax: string;
  currency: string;
  rubricId: string;
  category: string;
  originCountry: string;
  inStock: boolean;
  productIds: string[];
};

function draftOf(g: ManagerGroup | null, currency: string): Draft {
  const rule = g?.kind === "RULE" ? readShopGroupRule(g.rule) : null;
  return {
    name: g?.name ?? "",
    kind: g?.kind ?? "MANUAL",
    priceMax: rule?.priceMax ? String(rule.priceMax.amount) : "",
    currency: rule?.priceMax?.currency ?? currency,
    rubricId: rule?.rubricId ?? "",
    category: rule?.category ?? "",
    originCountry: rule?.originCountry ?? "",
    inStock: rule?.inStock === true,
    productIds: g?.productIds ?? [],
  };
}

function inputOf(d: Draft): ShopGroupInput {
  return {
    name: d.name,
    kind: d.kind,
    rule: {
      priceMax: d.priceMax,
      currency: d.currency,
      rubricId: d.rubricId,
      category: d.category,
      originCountry: d.originCountry,
      inStock: d.inStock,
    },
    productIds: d.productIds,
  };
}

/**
 * Свои группы витрины (слайс JT). Предпросмотр «подходит N позиций» считается тем же
 * `groupMembers`, что витрина, — на каждое нажатие, без запроса к серверу.
 */
export function ShopGroupsManager({
  companyId,
  locale,
  groups,
  offers,
  rubrics,
  categories,
  countries,
  currencies,
  editable,
}: {
  companyId: string;
  locale: string;
  groups: ManagerGroup[];
  offers: ManagerOffer[];
  rubrics: { id: string; label: string }[];
  categories: { key: string; label: string }[];
  countries: string[];
  currencies: string[];
  editable: boolean;
}) {
  const t = useTranslations("cabinetShopGroups");
  const format = useFormatter();
  const country = useCountryName();
  const router = useRouter();
  const [pending, start] = useTransition();
  const defaultCurrency = offers[0]?.currency ?? currencies[0] ?? "EUR";
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const current = editing && editing !== "new" ? (groups.find((g) => g.id === editing) ?? null) : null;
  const [draft, setDraft] = useState<Draft>(() => draftOf(null, defaultCurrency));
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const money = (n: number, c: string) => {
    try {
      return format.number(n, { style: "currency", currency: c });
    } catch {
      return `${n} ${c}`;
    }
  };

  const open = (target: string | "new") => {
    setError(null);
    setConfirmDelete(null);
    setEditing(target);
    setDraft(draftOf(target === "new" ? null : (groups.find((g) => g.id === target) ?? null), defaultCurrency));
  };

  const preview = useMemo(() => {
    const parsed = validateShopGroup(inputOf(draft));
    if (!parsed.ok) return null;
    const def =
      parsed.data.kind === "MANUAL"
        ? { id: "x", kind: "MANUAL" as const, productIds: parsed.data.productIds }
        : { id: "x", kind: "RULE" as const, rule: parsed.data.rule };
    return groupMembers(def, offers);
  }, [draft, offers]);

  const dirty = useMemo(() => {
    const base = draftOf(current, defaultCurrency);
    return JSON.stringify(base) !== JSON.stringify(draft);
  }, [current, draft, defaultCurrency]);

  // Позиции ручной группы, которых сейчас нет на витрине (пауза предложения) — их
  // не теряем при сохранении и говорим числом (правило BK).
  const hiddenSelected = draft.productIds.filter((id) => !offers.some((o) => o.productId === id)).length;

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveShopGroup(companyId, current?.id ?? null, inputOf(draft));
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setEditing(null);
      router.refresh();
    });

  const remove = (id: string) =>
    start(async () => {
      if (confirmDelete !== id) {
        setConfirmDelete(id);
        return;
      }
      const res = await deleteShopGroup(companyId, id);
      if (!res.ok) setError(res.reason);
      setConfirmDelete(null);
      setEditing(null);
      router.refresh();
    });

  const move = (id: string, dir: -1 | 1) =>
    start(async () => {
      await moveShopGroup(companyId, id, dir);
      router.refresh();
    });

  const toggle = (id: string) =>
    setDraft((d) => ({
      ...d,
      productIds: d.productIds.includes(id) ? d.productIds.filter((x) => x !== id) : [...d.productIds, id],
    }));

  const summary = (g: ManagerGroup) => {
    if (g.kind === "MANUAL") return t("kindManual");
    const rule = readShopGroupRule(g.rule);
    if (!rule) return t("ruleBroken");
    const parts: string[] = [];
    if (rule.priceMax) parts.push(t("condPrice", { price: money(rule.priceMax.amount, rule.priceMax.currency) }));
    if (rule.rubricId) parts.push(rubrics.find((r) => r.id === rule.rubricId)?.label ?? t("condRubricGone"));
    if (rule.category) parts.push(categories.find((c) => c.key === rule.category)?.label ?? rule.category);
    if (rule.originCountry) parts.push(t("condCountry", { country: country(rule.originCountry) }));
    if (rule.inStock) parts.push(t("condInStock"));
    return parts.join(" · ");
  };

  const form = (
    <div className="mt-3 space-y-4 rounded-[18px] border border-hairline bg-card-alt/40 p-4">
      <label className="block">
        <span className="text-[13px] font-medium">{t("name")}</span>
        <input
          className={`${INPUT} mt-1`}
          value={draft.name}
          maxLength={SHOP_GROUP_NAME_MAX + 10}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          placeholder={t("namePlaceholder")}
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        {(["MANUAL", "RULE"] as const).map((k) => {
          const look = adminChoiceLook(null, draft.kind === k);
          return (
            <button
              key={k}
              type="button"
              className={`${ADMIN_TILE_CHOICE} ${look.className}`}
              onClick={() => setDraft({ ...draft, kind: k })}
              aria-pressed={draft.kind === k}
            >
              <b className="text-[14px]">{k === "MANUAL" ? t("kindManual") : t("kindRule")}</b>
              <span className="mt-1 text-[12px] text-muted">{k === "MANUAL" ? t("kindManualHint") : t("kindRuleHint")}</span>
            </button>
          );
        })}
      </div>

      {draft.kind === "MANUAL" ? (
        <div>
          <div className="text-[13px] font-medium">{t("pickItems")}</div>
          {offers.length === 0 ? (
            <p className="mt-1 text-[12.5px] text-muted">{t("noOffers")}</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {offers.map((o) => (
                <li key={o.productId}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[12px] border border-hairline bg-card px-3 py-2">
                    <input
                      type="checkbox"
                      checked={draft.productIds.includes(o.productId)}
                      onChange={() => toggle(o.productId)}
                      className="h-5 w-5 shrink-0"
                    />
                    <span className="min-w-0 flex-1 break-words text-[13.5px]">{o.name}</span>
                    <span className="num shrink-0 text-[12.5px] text-muted">{money(o.price, o.currency)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {hiddenSelected > 0 ? <p className="mt-2 text-[12px] text-muted">{t("hiddenSelected", { count: hiddenSelected })}</p> : null}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[12.5px] text-muted">{t("ruleHint")}</p>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <label className="block min-w-0">
              <span className="text-[13px] font-medium">{t("priceMax")}</span>
              <input
                className={`${INPUT} mt-1`}
                inputMode="decimal"
                value={draft.priceMax}
                onChange={(e) => setDraft({ ...draft, priceMax: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="text-[13px] font-medium">{t("currency")}</span>
              <select
                className={`${INPUT} mt-1`}
                value={draft.currency}
                onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
              >
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {rubrics.length > 0 ? (
            <label className="block">
              <span className="text-[13px] font-medium">{t("rubric")}</span>
              <select className={`${INPUT} mt-1`} value={draft.rubricId} onChange={(e) => setDraft({ ...draft, rubricId: e.target.value })}>
                <option value="">{t("any")}</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {categories.length > 0 ? (
            <label className="block">
              <span className="text-[13px] font-medium">{t("category")}</span>
              <select className={`${INPUT} mt-1`} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                <option value="">{t("any")}</option>
                {categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {countries.length > 0 ? (
            <div>
              <div className="text-[13px] font-medium">{t("origin")}</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {["", ...countries].map((c) => {
                  const look = adminChoiceLook(null, draft.originCountry === c);
                  return (
                    <button
                      key={c || "any"}
                      type="button"
                      className={`${ADMIN_PILL} ${look.className}`}
                      onClick={() => setDraft({ ...draft, originCountry: c })}
                      aria-pressed={draft.originCountry === c}
                    >
                      {c ? country(c) : t("any")}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={draft.inStock}
              onChange={(e) => setDraft({ ...draft, inStock: e.target.checked })}
            />
            <span className="text-[13.5px]">{t("inStock")}</span>
          </label>
          <p className="text-[12px] text-muted">{t("ruleLive")}</p>
        </div>
      )}

      <p className="text-[13px]">
        {preview === null ? (
          <span className="text-muted">{t("previewNone")}</span>
        ) : (
          <span>{t("preview", { count: preview.length })}</span>
        )}
      </p>
      {error ? <p className="text-[13px] text-down">{t(`error.${error}` as never)}</p> : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={saveButtonClass(dirty)} disabled={pending || !dirty} onClick={save}>
          {current ? t("save") : t("create")}
        </button>
        <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setEditing(null)}>
          {t("cancel")}
        </button>
      </div>
      {current ? (
        <button type="button" className={ADMIN_BUTTON_DANGER} disabled={pending} onClick={() => remove(current.id)}>
          {confirmDelete === current.id ? t("deleteConfirm") : t("delete")}
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-3">
      {groups.length === 0 ? <p className="text-[13px] text-muted">{t("empty")}</p> : null}
      <ul className="space-y-2.5">
        {groups.map((g, i) => {
          const count = groupMembers(
            g.kind === "MANUAL"
              ? { id: g.id, kind: "MANUAL", productIds: g.productIds }
              : { id: g.id, kind: "RULE", rule: readShopGroupRule(g.rule) },
            offers,
          ).length;
          return (
            <li key={g.id} className="rounded-[18px] border border-hairline bg-card p-3">
              <div className="flex items-start gap-3">
                <LineIcon name="tag" className="mt-0.5 h-5 w-5 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="break-words text-[14.5px] font-semibold">{g.name}</div>
                  <div className="text-[12px] text-muted">
                    {t("itemsCount", { count })} · {summary(g)}
                  </div>
                  {count === 0 ? <div className="text-[12px] text-muted">{t("hiddenEmpty")}</div> : null}
                </div>
              </div>
              {editable ? (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending || i === 0} onClick={() => move(g.id, -1)}>
                    {t("up")}
                  </button>
                  <button
                    type="button"
                    className={ADMIN_BUTTON_SECONDARY}
                    disabled={pending || i === groups.length - 1}
                    onClick={() => move(g.id, 1)}
                  >
                    {t("down")}
                  </button>
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => open(g.id)}>
                    {t("edit")}
                  </button>
                </div>
              ) : null}
              {editing === g.id ? form : null}
            </li>
          );
        })}
      </ul>
      {editable ? (
        editing === "new" ? (
          form
        ) : (
          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => open("new")}>
            {t("new")}
          </button>
        )
      ) : (
        <p className="text-[13px] text-muted">{t("readOnly")}</p>
      )}
      <p className="text-[12px] text-muted">
        {t("showcaseNote")}{" "}
        <a href={`/${locale}/companies/${companyId}/showcase`} className="underline">
          {t("openShowcase")}
        </a>
      </p>
    </div>
  );
}
