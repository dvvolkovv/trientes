import { redirect } from "next/navigation";
import { profileHref } from "@/lib/cabinet/profile-tabs";

export default async function SettingsRedirect({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect(profileHref(locale, "settings"));
}
