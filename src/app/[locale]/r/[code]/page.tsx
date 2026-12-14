import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ADMIN_BUTTON, ADMIN_COLUMN } from "@/lib/admin-ui";
import { readLinkByCode, boundElsewhere } from "@/lib/referrals/store";
import { claimVerdict, referralState } from "@/lib/referrals/rules";
import { visibleProfile } from "@/lib/person/profile";
import type { StoredPersonProfile } from "@/lib/person/profile";
import { ClaimReferral } from "@/components/product/claim-referral";

export const dynamic = "force-dynamic";

/**
 * Страница рекомендации (слайс GI, ТЗ: «тот, кто открыл ссылку, видит карточку с
 * пометкой «Рекомендует @nickname» и аватаром рекомендателя»).
 *
 * **Закрепление — нажатие, а не открытие страницы.** ТЗ пишет «первый, кто зашёл»; у нас
 * это невозможно сделать честно: `GET` обязан быть безопасным, а префетч браузера и
 * случайный заход сожгли бы одноразовую ссылку, не спросив человека. Поэтому страница
 * показывает, что рекомендуют и сколько живёт ссылка, а закрепляет кнопка — «первый, кто
 * нажал». Гость видит ту же карточку и вход с `?next=` сюда же: это и есть «при
 * необходимости зарегистрировался» из ТЗ.
 */
export default async function ReferralLandingPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("referrals");

  const link = await readLinkByCode(code);
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  if (!link) {
    return (
      <main className={`${ADMIN_COLUMN} max-w-md py-8 md:py-12`}>
        <h1 className="mb-2 text-2xl font-bold">{t("landing.notFound")}</h1>
        <Link href={`/${locale}/products`} className="text-sm font-medium text-accent">
          {t("landing.toCatalog")}
        </Link>
      </main>
    );
  }

  const now = new Date();
  const state = referralState(link, now);
  const verdict = userId
    ? claimVerdict({
        link: {
          recommenderUserId: link.recommenderUserId,
          claimedByUserId: link.claimedByUserId,
          expiresAt: link.expiresAt,
          claimedAt: link.claimedAt,
          purchasedAt: link.purchasedAt,
          holdUntil: link.holdUntil,
          cancelledAt: link.cancelledAt,
        },
        viewerId: userId,
        boundElsewhere: await boundElsewhere({ userId, productId: link.productId, exceptId: link.id, now }),
        now,
      })
    : null;

  // Профиль рекомендателя — глазами постороннего: имя и аватар видны только если он сам
  // их открыл (уровни видимости GD). Имя входа видно всегда — по нему его и зовут.
  const profile = (await prisma.personProfile.findUnique({
    where: { userId: link.recommenderUserId },
  })) as StoredPersonProfile | null;
  const card = visibleProfile(profile, link.recommender, "guest");
  const who = card.name ?? (card.username ? `@${card.username}` : t("landing.someone"));

  const photos = Array.isArray(link.product.photos) ? (link.product.photos as { url?: string }[]) : [];
  const cover = photos.find((p) => typeof p?.url === "string")?.url ?? null;
  const productHref = `/${locale}/product/${link.product.slug}`;
  const percent = Number(link.rewardPercent);

  return (
    <main className={`${ADMIN_COLUMN} max-w-md py-8 md:py-12`}>
      <div className="num mb-4 text-[11px] uppercase tracking-[0.3em] text-accent">● {t("landing.kicker")}</div>

      <div className="mb-4 flex items-center gap-3">
        {card.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.image} alt="" className="h-10 w-10 rounded-full object-cover" />
        ) : (
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted/20 text-sm font-semibold">
            {(card.username ?? "?").slice(0, 1).toUpperCase()}
          </span>
        )}
        <p className="text-sm font-semibold">{t("landing.recommends", { who })}</p>
      </div>

      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" className="mb-4 aspect-[856/540] w-full rounded-2xl object-cover" />
      ) : null}

      <h1 className="mb-1 break-words text-2xl font-bold tracking-[-0.02em]">{link.product.name}</h1>
      <p className="mb-6 text-sm text-muted">{t("landing.seller", { company: link.company.displayName })}</p>

      {/* Состояние ссылки — словами и до нажатия: сгоревшая, чужая и своя же читаются
          по-разному, и общая фраза «не сработало» ни о чём не говорит (правило BG). */}
      {state !== "active" && state !== "claimed" ? (
        <p className="mb-4 rounded-xl border border-border p-3 text-sm">{t(`landing.state.${state}`)}</p>
      ) : null}

      {!userId ? (
        <Link href={`/${locale}/login?next=${encodeURIComponent(`/${locale}/r/${code}`)}`} className={ADMIN_BUTTON}>
          {t("landing.signIn")}
        </Link>
      ) : verdict?.ok && verdict.already ? (
        /* Вернулся по своей же закреплённой ссылке: кнопки нет вовсе — ниже уже стоит
           «Открыть товар», и вторая с тем же словом сделала бы нажатие неоднозначным
           (правило AI). Вместо неё — то, чего человек не знает: ссылка уже его. */
        <p className="mb-4 rounded-xl border border-border p-3 text-sm">{t("landing.yours")}</p>
      ) : verdict?.ok ? (
        <ClaimReferral code={code} locale={locale} />
      ) : verdict && (state === "active" || state === "claimed") ? (
        /* Отказ печатается только тогда, когда он **о закреплении**. У сгоревшей и
           отменённой причину уже назвала плашка состояния, и вторая строка о том же
           читалась бы как второе событие (правило CV). */
        <p className="mb-4 rounded-xl border border-border p-3 text-sm">{t(`error.${verdict.reason}`)}</p>
      ) : null}

      <Link href={productHref} className="mt-4 block text-sm font-medium text-accent">
        {t("landing.openProduct")}
      </Link>

      {/* Денег здесь нет и не обещается: кошелька у платформы нет, и говорим это прямо,
          а не оставляем на догадку (правило BN). */}
      <p className="mt-6 text-[11px] leading-snug text-muted">{t("landing.note", { percent })}</p>
    </main>
  );
}
