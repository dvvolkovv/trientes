"use client";

import { useState, useTransition, useMemo } from "react";
import { FilePicker } from "@/components/common/file-picker";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { saveCompanyProfile } from "@/app/actions/company";
import { COUNTRIES } from "@/lib/countries";
import { useCountryName } from "@/components/common/country-names";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { MERCHANT_CATEGORIES } from "@/lib/merchant-categories";
import { INDUSTRIES, INDUSTRY_CUSTOM_MAX } from "@/lib/industries";
import { LOGO_FITS, LOGO_SHAPES, logoBoxClass, logoImageClass } from "@/lib/company-logo";
import { HoursEditor } from "@/components/business/hours-editor";
import { defaultWeek, isEmptyWeek, type WeekHours } from "@/lib/opening-hours";
import { timezoneForCountry } from "@/lib/timezones";

import { LineIcon } from "@/components/icons/line-icon";
import { PAYMENT_METHODS } from "@/lib/payment-methods";

type Initial = {
  legalName: string; displayName: string; description: string;
  website: string; logoUrl: string;
  country: string; countryCode: string;
  city: string; street: string; houseNumber: string; postalCode: string;
  address: string; phone: string; email: string;
  /** Слайс BN: вид заведения и политика возврата — свободные поля. */
  category: string; returnPolicy: string; returnDays: string;
  /** Слайс BU: отрасль, своя рубрика, вид логотипа. */
  industry: string; industryCustom: string; logoShape: string; logoFit: string;
  /** Слайс BV: публичные реквизиты. Правка требует бумаги, как юридическое имя. */
  registrationNumber: string; taxNumber: string;
};

const EMPTY: Initial = {
  legalName: "", displayName: "", description: "", website: "", logoUrl: "",
  country: "", countryCode: "", city: "", street: "", houseNumber: "",
  postalCode: "", address: "", phone: "", email: "",
  category: "", returnPolicy: "", returnDays: "",
  industry: "", industryCustom: "", logoShape: "", logoFit: "",
  registrationNumber: "", taxNumber: "",
};

type Doc = { kind: string; url: string; label: string | null };

const DOC_KINDS = ["REGISTRATION_CERT", "TAX_CERT", "ID", "OTHER"] as const;

/**
 * Страны в выборе — на языке страницы и по его же алфавиту.
 *
 * Реестр `COUNTRIES` держит английские имена ключами (слайс FO), и список,
 * собранный из них, выходил на русский экран словами «Austria», «Germany» —
 * ровно то, что владелец увидел 19 декабря в карточке предприятия. Имя берём из
 * карты сервера (`useCountryName`: один автор имени на проект), порядок —
 * `localeCompare`, потому что алфавит у каждого языка свой.
 */
function useSortedCountries() {
  const locale = useLocale();
  const name = useCountryName();
  return useMemo(
    () => COUNTRIES.map((c) => ({ code: c.code, label: name(c.code) })).sort((a, b) => a.label.localeCompare(b.label, locale)),
    [name, locale],
  );
}

export function CompanyProfileForm({
  companyId,
  initial,
  /** Залистованное предприятие: модерируемые поля уходят правкой, а не в карточку. */
  moderated,
  backHref,
  initialHours,
  initialTimezone,
  initialAcceptsCrypto = false,
  initialPaymentMethods,
  acquiringCoins = [],
}: {
  companyId: string;
  initial?: Partial<Initial>;
  moderated: boolean;
  backHref?: string;
  /** Часы конторы (слайс BU). Расписание строкой не правится, поэтому своё поле. */
  initialHours?: WeekHours | null;
  initialTimezone?: string | null;
  /** Принимает ли предприятие криптовалюту — один факт вместо набора монет. */
  initialAcceptsCrypto?: boolean;
  /** Способы оплаты помимо монет (слайс BY): свободное поле. */
  initialPaymentMethods?: string[];
  /**
   * Тикеры, которые принимает эквайринг (ТЗ § 1). Непустой список означает, что
   * приём платежей подключён: тогда карточка называет монеты словами службы.
   * Пусто — приём не подключён, и подробностей у нас нет.
   */
  acquiringCoins?: string[];
}) {
  const t = useTranslations("business");
  const countries = useSortedCountries();
  const tk = useTranslations("business.kyb");
  const tCard = useTranslations("companyCard");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState<Initial>({ ...EMPTY, ...initial });
  const [docs, setDocs] = useState<Doc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  // Принимает ли предприятие криптовалюту — **единственный** вопрос про крипту
  // (решение владельца 6 декабря). Выбор монет убран: чем именно можно
  // заплатить, знает только служба оплаты, а отметки продавца были обещанием,
  // которое он исполнить не мог.
  const [acceptsCrypto, setAcceptsCrypto] = useState(initialAcceptsCrypto);
  // Способы оплаты помимо монет (слайс BY) — свободное поле, применяется сразу.
  const [payments, setPayments] = useState<string[]>(initialPaymentMethods ?? []);
  const [hours, setHours] = useState<WeekHours | null>(initialHours ?? null);
  const [timezone, setTimezone] = useState(initialTimezone ?? "");
  // Обновление от предыдущего состояния, а не от замыкания: два изменения в одном
  // кадре иначе затирают друг друга (поймано живым прогоном BU — нажатие формы
  // логотипа и отрасли подряд теряло форму).
  const set = <K extends keyof Initial>(k: K) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const value = e.target.value;
      setF((prev) => ({ ...prev, [k]: value }));
    };

  // Юридическое лицо подтверждается бумагой — и имя, и реквизиты (слайс BV). Блок
  // загрузки показывается ровно тогда, когда документальное поле действительно
  // поменяли: форма с полем, которое ни на что не влияет, хуже, чем её отсутствие.
  const changed = (k: keyof Initial) => f[k].trim() !== (initial?.[k] ?? "").trim();
  const legalNameChanged =
    moderated && (changed("legalName") || changed("registrationNumber") || changed("taxNumber"));

  async function upload(file: File) {
    setUploading(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("companyId", companyId);
      fd.append("file", file);
      const res = await fetch("/api/business/kyb/upload", { method: "POST", body: fd });
      const j = (await res.json()) as { url?: string; filename?: string; error?: string };
      if (res.ok && j.url) {
        setDocs((arr) => [...arr, { kind: "REGISTRATION_CERT", url: j.url!, label: j.filename ?? null }]);
      } else setErr(t(`err.${j.error ?? "generic"}`));
    } catch {
      setErr(t("err.generic"));
    } finally {
      setUploading(false);
    }
  }

  async function uploadLogo(file: File) {
    setLogoUploading(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("companyId", companyId);
      fd.append("file", file);
      const res = await fetch("/api/business/logo", { method: "POST", body: fd });
      const j = (await res.json()) as { url?: string; error?: string };
      // Маршрут уже записал адрес в предприятие — поле обновляем, чтобы человек
      // видел то же, что в базе, и не затёр его следующим сохранением.
      if (res.ok && j.url) setF((prev) => ({ ...prev, logoUrl: j.url! }));
      else setErr(t(`err.${j.error ?? "generic"}`));
    } catch {
      setErr(t("err.generic"));
    } finally {
      setLogoUploading(false);
    }
  }

  function save() {
    setMsg(null);
    setErr(null);
    start(async () => {
      const res = await saveCompanyProfile(
        companyId,
        {
          ...f,
          // Country name auto-derived from selected code if user only picked from list.
          country: f.country || (COUNTRIES.find((c) => c.code === f.countryCode)?.name ?? ""),
          // Пустое расписание — это «часов нет», а не семь закрытых дней.
          hours: hours && !isEmptyWeek(hours) ? hours : null,
          timezone: timezone || null,
          acceptsCrypto,
          paymentMethods: payments,
        },
        docs,
      );
      if (res.ok) {
        setMsg(res.moderated && res.moderated > 0 ? t("profileSentToReview", { count: res.moderated }) : t("profileSaved"));
        router.refresh();
      } else setErr(t(`err.${res.reason}`));
    });
  }

  const input = "w-full bg-bg-tint border border-hairline rounded-md px-3 py-2 text-[13px]";
  const label = "block text-[11px] uppercase tracking-wider text-muted mb-1";
  const field = (k: keyof Initial, extra?: React.ReactNode) => (
    <div>
      <label className={label} htmlFor={`company-${k}`}>
        {t(k as string)}
      </label>
      <input id={`company-${k}`} className={input} value={f[k]} onChange={set(k)} />
      {extra}
    </div>
  );

  return (
    <div className="space-y-4">
      {moderated ? (
        <p className="rounded-md border border-hairline bg-card-alt p-3 text-[12px] text-muted">
          {t("moderatedEditHint")}
        </p>
      ) : null}

      <div className="space-y-3">
        {field("legalName")}
        {/* Реквизиты стоят рядом с юридическим именем, а не в конце формы: это
            одно и то же лицо, названное тремя способами, и правятся они вместе. */}
        {field("registrationNumber")}
        {field("taxNumber", <p className="mt-1 text-[11px] text-muted">{t("requisitesHint")}</p>)}
        {field("displayName")}
        <div>
          <label className={label} htmlFor="company-description">{t("description")}</label>
          <textarea id="company-description" className={input} value={f.description} onChange={set("description")} rows={4} />
        </div>
        {/* Приём криптовалюты — один переключатель (решение владельца 6 декабря).
            Набора монет здесь больше нет: его отдаёт служба оплаты, и пока
            приём платежей не подключён, карточка говорит ровно «берём
            криптовалюту». Подключён — рядом стоит живой список службы, и он
            обновляется сам. */}
        <div className="space-y-2">
          <span className={label}>{t("acceptedCoins")}</span>
          <button
            type="button"
            onClick={() => setAcceptsCrypto((v) => !v)}
            disabled={pending}
            aria-pressed={acceptsCrypto}
            className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[14px] border px-3.5 text-[13px] font-semibold transition-colors ${
              acceptsCrypto ? "border-accent bg-accent/10" : "border-hairline bg-card-alt text-muted-strong"
            }`}
          >
            <span>{t("acceptsCrypto")}</span>
            <span aria-hidden>{acceptsCrypto ? "✓" : "—"}</span>
          </button>
          {acceptsCrypto ? (
            <div className="rounded-[14px] border border-hairline bg-bg-tint p-3">
              <p className="text-[12px] text-muted-strong">
                {acquiringCoins.length > 0 ? t("acquiringCoinsHint") : t("coinsFromAcquiringHint")}
              </p>
              {acquiringCoins.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {acquiringCoins.map((symbol) => (
                    <span
                      key={symbol}
                      className="num rounded-full border border-hairline bg-card px-2.5 py-1 text-[12px] font-semibold"
                    >
                      {symbol}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="space-y-2">
          {/* Чем ещё платят (слайс BY). Свободное поле: оно не фильтрует карту и
              не меняет ни места, ни хозяина — а неправда ловится жалобой. */}
          <span className={label}>{t("paymentMethods")}</span>
          <div className="flex flex-wrap gap-2">
            {PAYMENT_METHODS.map((m) => {
              const on = payments.includes(m.key);
              return (
                <button
                  key={m.key}
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    setPayments((a) => (a.includes(m.key) ? a.filter((x) => x !== m.key) : [...a, m.key]))
                  }
                  className={`inline-flex h-11 items-center gap-2 rounded-full border px-4 text-[12.5px] font-semibold ${
                    on ? "border-accent bg-accent/12 text-foreground" : "border-hairline bg-bg-tint text-muted"
                  }`}
                >
                  <LineIcon name={m.key} className="h-[17px] w-[17px]" />
                  {tCard(`payment.${m.key}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Логотип: файлом или ссылкой, и сразу видно, как он встанет в окно
            (слайс BU). Прежде поле было одно — адрес, — и у заведения без своего
            сайта окно логотипа оставалось пустым навсегда. */}
        <div className="space-y-2">
          <span className={label}>{t("logoSection")}</span>
          <div className="flex items-center gap-3">
            <div className={`${logoBoxClass(f.logoShape)} h-16 w-16 shrink-0`}>
              {f.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.logoUrl} alt="" className={logoImageClass(f.logoFit)} />
              ) : (
                <LineIcon name="building" className="h-6 w-6 text-muted" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <FilePicker
                label={logoUploading ? t("logoUploading") : t("logoFileLabel")}
                accept="image/png,image/jpeg,image/webp"
                disabled={logoUploading || pending}
                onFiles={(files) => void uploadLogo(files[0]!)}
              />
              <p className="mt-1 text-[11px] text-muted">{t("logoFileHint")}</p>
            </div>
          </div>
          {field("logoUrl")}
          <div className="flex flex-wrap gap-1.5">
            {LOGO_SHAPES.map((shape) => {
              const on = (f.logoShape || "rounded") === shape;
              return (
                <button
                  key={shape}
                  type="button"
                  onClick={() => setF((prev) => ({ ...prev, logoShape: shape }))}
                  aria-pressed={on}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] ${
                    on ? "border-accent bg-accent/10 text-accent" : "border-hairline bg-bg-tint text-muted hover:border-accent/50"
                  }`}
                >
                  {t(`logoShape.${shape}`)}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LOGO_FITS.map((fit) => {
              const on = (f.logoFit || "contain") === fit;
              return (
                <button
                  key={fit}
                  type="button"
                  onClick={() => setF((prev) => ({ ...prev, logoFit: fit }))}
                  aria-pressed={on}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] ${
                    on ? "border-accent bg-accent/10 text-accent" : "border-hairline bg-bg-tint text-muted hover:border-accent/50"
                  }`}
                >
                  {t(`logoFit.${fit}`)}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-muted">{t("logoCenterHint")}</p>
        </div>
        {field("website", <p className="mt-1 text-[11px] text-muted">{t("websiteHint")}</p>)}
        {field("phone")}
        {field("email")}
      </div>

      {/* Вид заведения и политика возврата (слайс BN). Оба поля свободные: вид не
          меняет ни места, ни монет, ни хозяина, а политика возврата — собственное
          обещание продавца покупателю, и чем раньше оно на витрине, тем лучше. */}
      <div className="space-y-3">
        <div className="pt-1 text-[12px] uppercase tracking-wide text-muted">{t("categorySection")}</div>
        <div className="flex flex-wrap gap-1.5">
          {MERCHANT_CATEGORIES.map((c) => {
            const on = f.category === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setF((prev) => ({ ...prev, category: on ? "" : c.key }))}
                aria-pressed={on}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] ${
                  on ? "border-accent bg-accent/10 text-accent" : "border-hairline bg-bg-tint text-muted hover:border-accent/50"
                }`}
              >
                <span aria-hidden>{c.emoji}</span>
                {t(`category.${c.key}`)}
              </button>
            );
          })}
        </div>
        {/* Отрасль — вторая ось (слайс BU): вид заведения красит булавку и
            отвечает интересу маршрута, а отрасль говорит, чем предприятие
            занимается. Поэтому «строительство» не в том списке, а в этом. */}
        <div className="space-y-2">
          <span className={label}>{t("industrySection")}</span>
          <div className="flex flex-wrap gap-1.5">
            {INDUSTRIES.map((i) => {
              const on = f.industry === i.key;
              return (
                <button
                  key={i.key}
                  type="button"
                  onClick={() => setF((prev) => ({ ...prev, industry: on ? "" : i.key }))}
                  aria-pressed={on}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] ${
                    on ? "border-accent bg-accent/10 text-accent" : "border-hairline bg-bg-tint text-muted hover:border-accent/50"
                  }`}
                >
                  <span aria-hidden>{i.emoji}</span>
                  {t(`industryKind.${i.key}`)}
                </button>
              );
            })}
          </div>
          <div>
            <label className={label} htmlFor="company-industryCustom">{t("industryCustom")}</label>
            <input
              id="company-industryCustom"
              className={input}
              value={f.industryCustom}
              maxLength={INDUSTRY_CUSTOM_MAX}
              onChange={set("industryCustom")}
            />
            <p className="mt-1 text-[11px] text-muted">{t("industryCustomHint")}</p>
          </div>
        </div>

        <div>
          <label className={label} htmlFor="company-returnDays">{t("returnDays")}</label>
          <input
            id="company-returnDays"
            className={input}
            inputMode="numeric"
            value={f.returnDays}
            onChange={set("returnDays")}
            placeholder="14"
          />
        </div>
        <div>
          <label className={label} htmlFor="company-returnPolicy">{t("returnPolicy")}</label>
          <textarea
            id="company-returnPolicy"
            className={input}
            value={f.returnPolicy}
            onChange={set("returnPolicy")}
            rows={4}
          />
          <p className="mt-1 text-[11px] text-muted">{t("returnPolicyHint")}</p>
        </div>
      </div>

      <div className="space-y-3">
        <div className="pt-1 text-[12px] uppercase tracking-wide text-muted">{t("addressSection")}</div>
        <div>
          <label className={label} htmlFor="company-country">{t("country")}</label>
          <select id="company-country" className={input} value={f.countryCode} onChange={set("countryCode")}>
            <option value="">{t("country")}</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>{c.label} ({c.code})</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field("city")}
          {field("postalCode")}
        </div>
        <div className="grid grid-cols-[1fr_120px] gap-3">
          {field("street")}
          {field("houseNumber")}
        </div>
      </div>

      {/* Часы конторы (слайс BU): когда отвечает телефон, почта и человек.
          Часы торговли принадлежат точке и точкам отсюда не наследуются — у сети
          из десяти магазинов общих часов не бывает (правило BN). */}
      <div className="space-y-3">
        <div className="pt-1 text-[12px] uppercase tracking-wide text-muted">{t("officeHoursSection")}</div>
        <p className="text-[11px] text-muted">{t("officeHoursHint")}</p>
        {hours ? (
          <div className="space-y-2">
            <HoursEditor value={hours} timezone={timezone} onChange={setHours} onTimezoneChange={setTimezone} />
            <button
              type="button"
              onClick={() => setHours(null)}
              className="text-[12px] text-muted underline"
            >
              {t("hours.drop")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setHours(defaultWeek());
              // Пояс подставляем по стране, и только у однопоясной: без пояса
              // расписание видно, а «открыто сейчас» не показывается (правило BN).
              if (!timezone) {
                const tz = timezoneForCountry(f.countryCode);
                if (tz) setTimezone(tz);
              }
            }}
            className="inline-flex min-h-[40px] items-center rounded-[12px] border border-hairline bg-bg-tint px-3 text-[12px] hover:border-accent/50"
          >
            + {t("hours.add")}
          </button>
        )}
      </div>

      {legalNameChanged ? (
        <div className="rounded-md border border-yellow-500/30 bg-yellow-500/10 p-3">
          <div className="mb-1 text-[11px] uppercase tracking-wider text-yellow-500">
            {t("documentsRequiredTitle")}
          </div>
          <p className="mb-2 text-[12px] text-muted">{t("documentsRequiredHint")}</p>
          {docs.length > 0 ? (
            <ul className="mb-2 space-y-1 text-[12px]">
              {docs.map((d, i) => (
                <li key={d.url} className="flex items-center gap-2">
                  <select
                    className="rounded border border-hairline bg-bg-tint px-1.5 py-1 text-[11px]"
                    value={d.kind}
                    onChange={(e) =>
                      setDocs((arr) => arr.map((x, idx) => (idx === i ? { ...x, kind: e.target.value } : x)))
                    }
                  >
                    {DOC_KINDS.map((k) => (
                      <option key={k} value={k}>{tk(`kind.${k}`)}</option>
                    ))}
                  </select>
                  <span className="min-w-0 flex-1 truncate">{d.label ?? d.url}</span>
                  <button
                    type="button"
                    onClick={() => setDocs((arr) => arr.filter((_, idx) => idx !== i))}
                    className="text-[11px] text-muted underline"
                  >
                    {t("remove")}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <FilePicker
            label={uploading ? t("kybUploading") : t("kybFileLabel")}
            accept="application/pdf,image/png,image/jpeg,image/webp"
            disabled={uploading || docs.length >= 8}
            onFiles={(files) => void upload(files[0]!)}
          />
        </div>
      ) : null}

      <div className="space-y-2">
        <button
          type="button"
          disabled={pending || uploading || !f.legalName.trim() || !f.displayName.trim()}
          onClick={save}
          className={ADMIN_BUTTON}
        >
          {moderated ? t("sendForReview") : t("saveProfile")}
        </button>
        {backHref ? (
          <a href={backHref} className={ADMIN_BUTTON_SECONDARY}>
            {t("cancelEdit")}
          </a>
        ) : null}
      </div>
      {msg && <p className="text-[13px] text-accent">{msg}</p>}
      {err && <p className="text-[13px] text-red-400">{err}</p>}
    </div>
  );
}
