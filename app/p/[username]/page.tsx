import { PlayCta } from "@/app/PlayCta";
import { HomeLink } from "@/app/HomeLink";
import { notFound } from "next/navigation";
import { fetchOwnApi } from "@/lib/server/ownApi";
import type { Metadata } from "next";
import { serverT } from "@/lib/i18nServer";
import { evaluateBadges } from "@/lib/onchain/badgeCatalog";
import { BadgeGroups } from "@/app/BadgeGroups";

type PublicProfile = {
  username: string;
  joinedAt: string;
  hexesOwned: number;
  totalRuns: number;
  bestRunHexes: number;
  bestRunDistanceMeters: number;
  streak: number;
  bestStreak?: number;
  lifetimeDistanceMeters: number;
  cityCount: number;
  conquests: number;
  /** Conquests for the gated conquest badges (B055). Absent on old servers. */
  fairConquests?: number;
  countryCount: number;
  bestWeekBigRunDays?: number;
  bestCheckedRunHexes?: number;
  bestCheckedRunDistanceMeters?: number;
  leaguePodiums?: number;
  freeWeeksCompleted?: number;
  countedRecruits?: number;
  crewBlocks?: number;
  crewMember?: number;
  seasonTop10?: number;
  cityDuelWins?: number;
};

async function fetchProfile(username: string): Promise<PublicProfile | null> {
  const res = await fetchOwnApi(`/api/profile/${username}`);
  if (!res.ok) return null;
  return (await res.json()) as PublicProfile;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const profile = await fetchProfile(username);
  if (!profile) {
    return { title: "Player not found - MiniKlaim" };
  }
  return {
    title: `@${profile.username} - MiniKlaim`,
    description: `${profile.hexesOwned} blocks captured across ${profile.totalRuns} runs.`,
  };
}


export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const profile = await fetchProfile(username);
  if (!profile) notFound();

  const { locale, t } = await serverT();

  const bestKm =
    profile.bestRunDistanceMeters >= 1000
      ? `${(profile.bestRunDistanceMeters / 1000).toFixed(2)} km`
      : `${profile.bestRunDistanceMeters} m`;

  const badges = evaluateBadges(profile, locale === "es" ? "es" : "en");
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  const joinedLabel = new Date(profile.joinedAt).toLocaleDateString(
    locale === "es" ? "es" : "en",
    { month: "short", year: "numeric" },
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-5 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <HomeLink />
        <h1 className="mk-title text-2xl">{t("p.title")}</h1>
        <span className="w-16" />
      </header>

      <div className="flex flex-col items-center gap-1">
        <p className="mk-title text-[1.75rem]">
          <span className="text-mk-sub">@</span>
          <span>{profile.username}</span>
        </p>
        <p className="text-xs text-mk-sub">
          {t("p.joined")} {joinedLabel}
        </p>
      </div>

      <div className="flex justify-center gap-8 text-center">
        <BigStat label={t("p.stat.blocks")} value={profile.hexesOwned} />
        <BigStat label={t("p.stat.runs")} value={profile.totalRuns} />
        <BigStat
          label={
            profile.streak === 1 ? t("p.stat.dayStreak") : t("p.stat.daysStreak")
          }
          value={profile.streak}
        />
      </div>

      {(profile.bestRunHexes > 0 || profile.bestRunDistanceMeters > 0) && (
        <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-mk-sub">
          {profile.bestRunHexes > 0 && (
            <span>
              {t("p.bestRun")}{" "}
              <span className="font-semibold text-mk-text">
                {profile.bestRunHexes} {t("p.bestRun.blocks")}
              </span>
            </span>
          )}
          {profile.bestRunDistanceMeters > 0 && (
            <span>
              {t("p.longest")}{" "}
              <span className="font-semibold text-mk-text">{bestKm}</span>
            </span>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1 mk-flat px-4 py-3 text-sm">
        <p className="mb-1 text-center text-xs text-mk-sub">
          {t("p.badges.header")} {unlockedCount} {t("p.badges.of")} {badges.length}
        </p>
        <BadgeGroups badges={badges} locale={locale === "es" ? "es" : "en"} />
      </div>

      <PlayCta
        page="profile"
        className="mt-2 self-center rounded-md bg-mk-deep px-6 py-3 text-sm font-semibold text-white hover:bg-mk-deep"
        playLabel={t("p.cta.play")}
        minipayLabel={t("share.playInMiniPay")}
      />
    </main>
  );
}

function BigStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col items-center">
      <span className="mk-num text-[2.25rem] leading-none text-mk-text">{value}</span>
      <span className="text-xs text-mk-sub">{label}</span>
    </div>
  );
}
