import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { csrfToken } from "@/lib/csrf";
import { normalizePairCode, PAIRING_BURNED, pairingState, pairingTargetOf } from "@/lib/pay-link/pairing";
import { readPairingByCode } from "@/lib/pay-link/pairing-store";
import { payCabinetHref } from "@/lib/pay-link/parse";
import { WalletPairFinish } from "@/components/cabinet/wallet-pair-finish";

export const dynamic = "force-dynamic";

/**
 * Страница сопряжения (слайс ID) — запасной путь, пока кошелёк не узнаёт наш QR.
 *
 * Вход **обязателен**, и код обязан принадлежать вошедшему: иначе перехвативший код
 * подключил бы свою ссылку к чужой учётной записи, и платежи ушли бы ему. Кошельку вход
 * не нужен — он стучит в свой приёмник, где доказательством служит код в названии ссылки.
 */
export default async function WalletPairPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code: rawCode } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("walletPair");

  const here = `/${locale}/w/${rawCode}`;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(here)}`);

  const code = normalizePairCode(rawCode);
  const row = code ? await readPairingByCode(code) : null;
  const state = pairingState(row, new Date());
  const mine = row !== null && row.userId === userId;
  const target = row ? pairingTargetOf(row) : null;
  const csrf = await csrfToken();

  // Чужой код и несуществующий отвечают одинаково: знать, чей он, посторонний не должен
  // (правило DH).
  const bad = !code || !row || !mine || !target;

  return (
    <main className="mx-auto w-full max-w-[560px] overflow-x-clip px-4 py-8 md:px-6">
      <h1 className="text-[22px] font-bold tracking-[-0.02em]">{t("page.title")}</h1>

      {bad ? (
        <p className="mt-3 text-[14px] leading-snug text-muted">{t("error.code_unknown")}</p>
      ) : state === "used" ? (
        // Сгоревший от столкновения двух предложений код и использованный — разные вещи, и
        // человеку нужны разные слова: во втором случае он подтверждал сам, в первом — нет.
        <p className="mt-3 text-[14px] leading-snug text-muted">
          {t(row!.outcome === PAIRING_BURNED ? "error.code_burned" : "error.code_used")}
        </p>
      ) : state === "expired" ? (
        <p className="mt-3 text-[14px] leading-snug text-muted">{t("error.code_expired")}</p>
      ) : (
        <>
          <p className="mt-2 text-[13px] leading-snug text-muted">
            {target!.kind === "company" && row!.companyName
              ? t("page.forCompany", { company: row!.companyName })
              : t("page.forPersonal")}
          </p>
          <WalletPairFinish
            code={row!.code}
            proposed={row!.proposedLinkId}
            csrf={csrf ?? ""}
            cabinetHref={payCabinetHref(locale)}
            doneHref={
              target!.kind === "company"
                ? `/${locale}/cabinet/companies/${row!.companyId}/payments`
                : `/${locale}/cabinet/payments`
            }
          />
        </>
      )}
    </main>
  );
}
