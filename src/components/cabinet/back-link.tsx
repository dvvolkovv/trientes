import Link from "next/link";
import { DirArrow } from "@/components/dir-arrow";
import { ADMIN_TAB } from "@/lib/admin-ui";

/**
 * Кнопка возврата — одна на кабинет человека и на кабинет предприятия.
 *
 * Своей копии не заводим: вид кнопки уже разъехался бы по двадцати экранам (та же
 * болезнь, что со списком локалей в уборке AU). Высота 44 px — палец, а не
 * подчёркнутое слово (правило AN).
 */
export function CabinetBackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className={`${ADMIN_TAB} border-hairline text-muted hover:border-accent/60 hover:text-foreground`}
    >
      <DirArrow back /> {label}
    </Link>
  );
}
