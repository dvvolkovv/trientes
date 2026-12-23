import { useTranslations } from "next-intl";
import { LineIcon } from "@/components/icons/line-icon";

// Quick-jump chips on a coin page: smooth-scroll anchors to the page's sections.
// Pure anchors (no JS) — global `scroll-behavior: smooth` + each target's
// `scroll-mt` handle the motion and the offset under the top nav.
const CHIP =
  "num inline-flex items-center gap-1.5 text-[12px] uppercase tracking-wider px-3.5 py-1.5 rounded-md font-medium border border-hairline text-muted hover:text-foreground hover:border-foreground/40 transition-all";
// Знаки линейные, как во всём интерфейсе (слайс GU): эмодзи здесь читались набором
// наклеек — чужой цвет и чужая толщина рядом с набранным капслоком.
const ICON = "h-[14px] w-[14px] shrink-0";

export function SectionNav({ hasNews }: { hasNews: boolean }) {
  const t = useTranslations("detail");
  return (
    <nav className="flex flex-wrap items-center gap-2">
      <a href="#navigator" className={CHIP}>
        <LineIcon name="map" className={ICON} />
        {t("jumpNavigator")}
      </a>
      <a href="#exchanges" className={CHIP}>
        <LineIcon name="scales" className={ICON} />
        {t("jumpExchanges")}
      </a>
      {hasNews && (
        <a href="#news" className={CHIP}>
          <LineIcon name="news" className={ICON} />
          {t("jumpNews")}
        </a>
      )}
    </nav>
  );
}
