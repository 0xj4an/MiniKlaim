import { ImageResponse } from "next/og";
import {
  Brand,
  CardFrame,
  Column,
  MapPanel,
  NotFound,
  OG_SIZE,
  ogFonts,
  sampleMapSvg,
  StatRow,
} from "@/lib/og/brand";
import { fetchOwnApi } from "@/lib/server/ownApi";
import { serverT } from "@/lib/i18nServer";

export const alt = "MiniKlaim player profile";
export const size = OG_SIZE;
export const contentType = "image/png";

type PublicProfile = {
  username: string;
  hexesOwned: number;
  totalRuns: number;
  streak: number;
};

async function fetchProfile(username: string): Promise<PublicProfile | null> {
  const res = await fetchOwnApi(`/api/profile/${username}`);
  if (!res.ok) return null;
  return (await res.json()) as PublicProfile;
}

export default async function OgImage({
  params,
}: {
  // Next 15+ hands route params as a promise. Typed as a plain object and
  // read without awaiting, `params.username` was undefined, so every shared
  // profile link fetched /api/profile/undefined and previewed as "Player not
  // found" (and hammered the endpoint: 129 calls in 14 minutes on 27 Oct,
  // 57 of them rate-limited).
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const profile = await fetchProfile(username);
  const { t } = await serverT();
  const fonts = await ogFonts();

  if (!profile) {
    return new ImageResponse(notFoundCard(t("p.notFound")), { ...size, fonts });
  }

  return new ImageResponse(
    profileCard(profile, {
      blocks: t("p.stat.blocks"),
      runs: t("p.stat.runs"),
      streak:
        profile.streak === 1 ? t("p.stat.dayStreak") : t("p.stat.daysStreak"),
    }),
    {
      ...size,
      fonts,
      // A crawler asks for the same card hundreds of times in minutes
      // (P189). Ten minutes in its cache and an hour at the edge is fresh
      // enough for a preview and saves the render.
      headers: { "Cache-Control": "public, max-age=600, s-maxage=3600" },
    },
  );
}

type CardLabels = { blocks: string; runs: string; streak: string };

const PANEL = { width: 552, height: 534 };

/** The card itself, exported so a test can render it (see the .test file). */
export function notFoundCard(label: string) {
  return <NotFound label={label} />;
}

/** The player card (kit template profile-card). Exported for its test. */
export function profileCard(profile: PublicProfile, labels: CardLabels) {
  const name = `@${profile.username}`;
  return (
    <CardFrame
      left={
        <Column>
          <Brand logo={56} word={40} />
          <div
            style={{
              display: "flex",
              fontFamily: "BarlowC",
              fontWeight: 800,
              fontSize: name.length > 16 ? 56 : 72,
              lineHeight: 1,
            }}
          >
            {name}
          </div>
          {/* Numbers as formatted strings: a number child made Satori reject
              the div ("more than one child node"), a 502 for every link. */}
          <StatRow
            size={56}
            items={[
              { value: profile.hexesOwned.toLocaleString("en-US"), label: labels.blocks, orange: true },
              { value: profile.streak.toLocaleString("en-US"), label: labels.streak },
              { value: profile.totalRuns.toLocaleString("en-US"), label: labels.runs },
            ]}
          />
        </Column>
      }
      right={
        <MapPanel
          svg={sampleMapSvg(PANEL.width - 6, PANEL.height - 6, 22)}
          width={PANEL.width}
          height={PANEL.height}
        />
      }
    />
  );
}
