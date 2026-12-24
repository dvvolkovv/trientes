import { permanentRedirect } from "next/navigation";
import { profileHref } from "@/lib/cabinet/profile-tabs";

/** Второй фактор переехал в раздел «Безопасность» профиля (слайс BT). */
export default async function CabinetMfaPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  permanentRedirect(profileHref(locale, "security"));
}
