import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { ADMIN_BUTTON_SECONDARY, ADMIN_COLUMN } from "@/lib/admin-ui";
import { DirArrow } from "@/components/dir-arrow";
import { readBooksSales, readBooksTenant, type BooksBillingState, type BooksPlan, type BooksTenantRow } from "@/lib/books/admin";
import { IssueInvoiceButton, InvoiceActions, PlanForm, StatusForm, TenantPlanForm, TrialForm } from "@/components/admin/books-sales-forms";

export const dynamic = "force-dynamic";

/**
 * Админка продаж Trientes Books (слайс KO): тарифы с ценой и пробным периодом, организации
 * с использованием и состоянием подписки, счета за период с отметкой оплаты. Деньги идут мимо
 * сервиса (перевод), повторяющихся платежей в проекте нет — и экран говорит это словами.
 */

const STATE_TONE: Record<BooksBillingState, string> = {
  free: "text-muted", trial: "text-foreground", paid: "text-success", due: "text-accent", lapsed: "text-danger",
};

export default async function AdminBooksPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ t?: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);
  const { t: tenantId } = await searchParams;
  const t = await getTranslations("admin.booksSales");
  const tk = await getTranslations("common");
  const f = await getFormatter();
  const view = await readBooksSales();
  const card = tenantId ? await readBooksTenant(tenantId) : null;

  const day = (iso: string | null) => (iso ? f.dateTime(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso), { dateStyle: "medium", timeZone: "UTC" }) : "—");
  const money = (amount: string, currency: string) => {
    try { return f.number(Number(amount), { style: "currency", currency }); } catch { return `${amount} ${currency}`; }
  };
  const priceOf = (p: BooksPlan) => (p.paid && p.price ? `${money(p.price, p.currency)} / ${t(`period.${p.period}`)}` : t("plan.free"));
  const stateLine = (b: BooksTenantRow["billing"]) => t(`state.${b.state}`, { d: day(b.until) });

  return (
    <>
      <AdminNav locale={locale} active="books" />
      <div className={ADMIN_COLUMN}>
        <header className="mb-8">
          <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-3">{tk("kicker.admin")}</div>
          <h1 className="text-[32px] md:text-[40px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
          <p className="text-muted">{t("subtitle")}</p>
        </header>

        {!view ? <p className="text-muted">{t("notConfigured")}</p> : (
          <>
            {card && (
              <section className="mb-12 border border-hairline rounded-2xl p-4 md:p-6 min-w-0" id="tenant">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                  <h2 className="text-[24px] font-bold tracking-[-0.02em] break-words min-w-0">{card.tenant.name}</h2>
                  <Link className="text-sm text-muted underline" href={`/${locale}/admin/books`}>{t("close")}</Link>
                </div>
                <p className={`mb-1 font-semibold ${STATE_TONE[card.billing.state]}`}>{stateLine(card.billing)}</p>
                <p className="text-sm text-muted mb-1">
                  {t("tenant.usage", { docs: card.usage.documents_month, users: card.usage.users })}
                  {card.plan?.limits.documentsPerMonth ? ` · ${t("tenant.docsLimit", { n: card.plan.limits.documentsPerMonth })}` : ""}
                  {card.plan?.limits.users ? ` · ${t("tenant.usersLimit", { n: card.plan.limits.users })}` : ""}
                </p>
                {card.tenant.status === "SUSPENDED" && <p className="text-sm text-danger mb-1">{t("tenant.suspended", { reason: card.tenant.suspend_reason ?? "—" })}</p>}
                {card.tenant.source === "trientes" && card.tenant.external_id && (
                  <p className="text-sm mb-4"><Link className="underline" href={`/${locale}/admin/companies/${card.tenant.external_id}`}>{t("tenant.company")}</Link></p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
                  <TenantPlanForm id={card.tenant.id} current={card.tenant.plan} plans={view.plans.filter((p) => p.active || p.key === card.tenant.plan).map((p) => ({ key: p.key, name: p.name }))} />
                  {card.plan?.paid ? <TrialForm id={card.tenant.id} /> : <p className="text-sm text-muted">{t("tenant.trialFree")}</p>}
                  <StatusForm id={card.tenant.id} suspended={card.tenant.status === "SUSPENDED"} />
                </div>

                <h3 className="text-[18px] font-bold mt-8 mb-2">{t("invoice.title")}</h3>
                <p className="text-sm text-muted mb-3">{t("invoice.note")}</p>
                {card.plan?.paid && card.next_period && (
                  <p className="text-sm mb-2">{t("invoice.next", { from: day(card.next_period.from), to: day(card.next_period.to), amount: money(card.plan.price ?? "0", card.plan.currency) })}</p>
                )}
                <div className="max-w-md">
                  <IssueInvoiceButton id={card.tenant.id} disabledReason={
                    !card.plan?.paid ? t("invoice.freeHint") : card.invoices.some((i) => i.status === "ISSUED") ? t("invoice.openHint") : null
                  } />
                </div>
                <div className="flex flex-col gap-3 mt-4">
                  {card.invoices.length === 0 && <p className="text-sm text-muted">{t("invoice.none")}</p>}
                  {card.invoices.map((i) => (
                    <div key={i.id} className="border border-hairline rounded-xl p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="font-semibold">{t("invoice.number", { n: i.number })} · {money(i.amount, i.currency)}</div>
                        <div className="text-sm text-muted">{t(`invoice.status.${i.status}`)}</div>
                      </div>
                      <p className="text-sm text-muted">{t("invoice.period", { from: day(i.period_from), to: day(i.period_to) })} · {t("invoice.due", { d: day(i.due_at) })}</p>
                      {i.status === "PAID" && <p className="text-sm text-muted break-words">{t("invoice.paidLine", { d: day(i.paid_at), ref: i.paid_ref ?? "—", who: i.paid_by ?? "—" })}</p>}
                      {i.status === "VOID" && <p className="text-sm text-muted break-words">{t("invoice.voidLine", { d: day(i.void_at), reason: i.void_reason ?? "—" })}</p>}
                      {i.status === "ISSUED" && <div className="max-w-md"><InvoiceActions id={i.id} /></div>}
                    </div>
                  ))}
                </div>

                {card.events.length > 0 && (
                  <>
                    <h3 className="text-[18px] font-bold mt-8 mb-2">{t("events")}</h3>
                    <ul className="text-sm flex flex-col gap-1">
                      {card.events.map((e, n) => (
                        <li key={n} className="flex flex-wrap gap-x-3 min-w-0"><span className="text-muted num">{day(e.at)}</span><span className="break-words min-w-0">{t.has(`action.${e.action}`) ? t(`action.${e.action}`) : e.action}</span></li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}

            <h2 className="text-[22px] font-bold mb-3">{t("tenants")}</h2>
            {view.tenants.length === 0 ? <p className="text-muted mb-10">{t("tenantsNone")}</p> : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-10">
                {view.tenants.map((x) => (
                  <Link key={x.id} href={`/${locale}/admin/books?t=${x.id}#tenant`} className="border border-hairline rounded-xl p-4 min-w-0 hover:bg-card-alt">
                    <div className="font-semibold break-words">{x.name}</div>
                    <div className={`text-sm ${STATE_TONE[x.billing.state]}`}>{view.plans.find((p) => p.key === x.plan)?.name ?? x.plan} · {stateLine(x.billing)}</div>
                    <div className="text-sm text-muted">
                      {t("tenant.usage", { docs: x.usage.documents_month, users: x.usage.users })}
                      {x.open_invoices ? ` · ${t("tenant.openInvoices", { n: x.open_invoices })}` : ""}
                      {x.status === "SUSPENDED" ? ` · ${t("tenant.suspendedShort")}` : ""}
                    </div>
                  </Link>
                ))}
              </div>
            )}
            {view.truncated && <p className="text-sm text-muted mb-10">{t("truncated")}</p>}

            <h2 className="text-[22px] font-bold mb-1">{t("plans")}</h2>
            <p className="text-sm text-muted mb-3">{t("plansNote")}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {view.plans.map((p) => (
                <div key={p.key} className="border border-hairline rounded-xl p-4 min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                    <div className="font-semibold">{p.name} <span className="text-muted num text-sm">{p.key}</span></div>
                    <div className="text-sm text-muted">{priceOf(p)} · {t("plan.tenants", { n: p.tenants })}{p.active ? "" : ` · ${t("plan.inactive")}`}</div>
                  </div>
                  <PlanForm plan={p} />
                </div>
              ))}
              <div className="border border-dashed border-hairline rounded-xl p-4 min-w-0">
                <div className="font-semibold mb-3">{t("plan.new")}</div>
                <PlanForm plan={null} />
              </div>
            </div>
          </>
        )}
        <p className="mt-8"><Link className={ADMIN_BUTTON_SECONDARY} href={`/${locale}/admin`}><DirArrow back /> {tk("kicker.admin")}</Link></p>
      </div>
    </>
  );
}
