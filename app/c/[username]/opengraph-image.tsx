import { ImageResponse } from "next/og";
import {
  Brand,
  CardFrame,
  Column,
  MapPanel,
  NotFound,
  OG,
  OG_SIZE,
  ogFonts,
  sampleMapSvg,
  StatRow,
} from "@/lib/og/brand";
import { fetchOwnApi } from "@/lib/server/ownApi";
import { serverT } from "@/lib/i18nServer";

export const alt = "Join my crew on MiniKlaim";
export const size = OG_SIZE;
export const contentType = "image/png";

type PublicProfile = {
  username: string;
  hexesOwned: number;
  totalRuns: number;
};

async function fetchProfile(username: string): Promise<PublicProfile | null> {
  const res = await fetchOwnApi(`/api/profile/${username}`);
  if (!res.ok) return null;
  return (await res.json()) as PublicProfile;
}

/**
 * The crew invite card (B016), the preview of /c/<username> links posted to
 * X or WhatsApp: the kit's profile-card frame with the crew's name, the ask
 * and the recruiter's own public numbers. The crew's score is private to the
 * recruiter until a week is reviewed, so the card does not show it.
 */
export default async function OgImage({
  params,
}: {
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
    crewCard(profile, {
      join: t("crew.og.join"),
      blocks: t("p.stat.blocks"),
      runs: t("p.stat.runs"),
    }),
    {
      ...size,
      fonts,
      // Same as the profile card: crawlers ask in bursts (P189).
      headers: { "Cache-Control": "public, max-age=600, s-maxage=3600" },
    },
  );
}

const PANEL = { width: 552, height: 534 };

export function notFoundCard(label: string) {
  return <NotFound label={label} />;
}

export function crewCard(
  profile: PublicProfile,
  labels: { join: string; blocks: string; runs: string },
) {
  const name = `@${profile.username}`;
  return (
    <CardFrame
      left={
        <Column>
          <Brand logo={56} word={40} />
          <div style={{ display: "flex", flexDirection: "column" }}>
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
            <div
              style={{
                display: "flex",
                marginTop: 16,
                fontFamily: "BarlowC",
                fontWeight: 800,
                fontSize: 44,
                lineHeight: 1.05,
                color: OG.orange,
              }}
            >
              {labels.join}
            </div>
          </div>
          <StatRow
            size={56}
            items={[
              { value: profile.hexesOwned.toLocaleString("en-US"), label: labels.blocks, orange: true },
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
