import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HomeLink } from "@/app/HomeLink";
import { PlayCta } from "@/app/PlayCta";
import { crewsPublic } from "@/lib/crew/view";
import { serverT } from "@/lib/i18nServer";
import { fetchOwnApi } from "@/lib/server/ownApi";

type PublicProfile = { username: string };

async function fetchProfile(username: string): Promise<PublicProfile | null> {
  const res = await fetchOwnApi(`/api/profile/${username}`);
  if (!res.ok) return null;
  return (await res.json()) as PublicProfile;
}

type Props = {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const profile = await fetchProfile(username);
  if (!profile) return { title: "Player not found - MiniKlaim" };
  const { t } = await serverT();
  const title = t("crew.landing.title").replace("{name}", `@${profile.username}`);
  return {
    title: `${title} - MiniKlaim`,
    description: t("meta.share"),
    openGraph: { title, description: t("meta.share") },
    twitter: { card: "summary_large_image", title, description: t("meta.share") },
  };
}

/**
 * The crew invite page (B016 v1), /c/<username>?ref=<username>&src=..., where
 * the Invite and Post on X buttons point. The layout's RefCapture keeps the
 * ref; the one button goes home inside MiniPay (or opens this page in
 * MiniPay from anywhere else). Home, not /run: the referral is sent from home
 * once the player has a name, and the server refuses it from a player who
 * ran in the last 30 days, so a run started here first would lose the crew. Before crews open it forwards to the
 * player's profile with the same query, so a link shared early still works.
 */
export default async function CrewInvitePage({ params, searchParams }: Props) {
  const { username } = await params;
  const profile = await fetchProfile(username);
  if (!profile) notFound();

  if (!crewsPublic(Date.now())) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(await searchParams)) {
      if (typeof v === "string") q.set(k, v);
    }
    const qs = q.toString();
    redirect(`/p/${profile.username}${qs ? `?${qs}` : ""}`);
  }

  const { t } = await serverT();

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <HomeLink />
        <span className="w-16" />
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="mk-title text-[1.75rem] leading-tight [text-wrap:balance]">
          {t("crew.landing.title").replace("{name}", `@${profile.username}`)}
        </p>
        <p className="text-sm text-mk-sub">{t("home.tagline")}</p>
        <PlayCta
          page="crew"
          href="/"
          className="mk-btn mt-2 px-8"
          playLabel={t("crew.landing.cta")}
          minipayLabel={t("crew.landing.minipay")}
        />
      </div>
    </main>
  );
}
