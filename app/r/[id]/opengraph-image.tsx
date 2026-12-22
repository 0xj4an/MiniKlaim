import { ImageResponse } from "next/og";
import { serverT } from "@/lib/i18nServer";
import {
  Brand,
  CardFrame,
  Column,
  MapPanel,
  NotFound,
  OG,
  OG_SIZE,
  ogFonts,
  runMapSvg,
  sampleMapSvg,
  StatRow,
} from "@/lib/og/brand";
import { groupNumber } from "@/lib/formatNumber";
import { isMoveMode, moveModeLabelKey } from "@/lib/runs/moveMode";
import {
  distanceLabel,
  durationLabel,
  fetchRunCard,
  placeLabel,
  speedLabel,
  type RunCard,
} from "@/lib/share/runCard";
import { runShape } from "@/lib/share/runShape";

export const alt = "A MiniKlaim run";
export const size = OG_SIZE;
export const contentType = "image/png";

const PANEL = { width: 552, height: 534 };

/**
 * The picture a shared run shows on X, Facebook and in chats, in the kit's
 * run-card look: the count and the run's figures on the left, the blocks it
 * captured on the right as they look in the game (orange on their ink edge
 * and drop, a white dot where it started, the sun flag where it ended).
 *
 * The board has no streets of its own and no coordinates: it shows what the
 * run looked like, not where the player lives.
 */
export default async function OgImage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const card = await fetchRunCard(id);
  const { t, locale } = await serverT();
  const fonts = await ogFonts();
  if (!card) {
    return new ImageResponse(notFoundCard(t("r.notFound")), { ...size, fonts });
  }
  return new ImageResponse(
    runCard(card, {
      player: t("r.player"),
      blocks: card.hexesClaimed === 1 ? t("r.blocks.one") : t("r.blocks"),
      place: placeLabel(card.city, card.country, locale),
      distance: t("r.stat.distance"),
      time: t("r.stat.time"),
      speed: t("r.stat.speed"),
      mode: isMoveMode(card.moveMode) ? t(moveModeLabelKey(card.moveMode)) : "",
      tagline: t("home.tagline"),
      locale,
    }),
    {
      ...size,
      fonts,
      // A finished run does not change, so the picture can be kept.
      headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" },
    },
  );
}

/** Exported so a test can render it (Satori rejects layouts TypeScript allows). */
export function notFoundCard(label: string) {
  return <NotFound label={label} />;
}

export type CardLabels = {
  player: string;
  blocks: string;
  place: string;
  distance: string;
  time: string;
  speed: string;
  mode: string;
  tagline: string;
  /** The one language every word and number on the card is in. */
  locale: string;
};

/** Exported so the renderer itself is covered by a test. */
export function runCard(card: RunCard, labels: CardLabels) {
  const inner = { width: PANEL.width - 6, height: PANEL.height - 6, padding: 64 };
  const shape = runShape(card.h3Ids, inner);
  const moved = card.distanceMeters > 0;
  const speed = speedLabel(card, labels.locale);
  const count = groupNumber(card.hexesClaimed, labels.locale);
  const countSize = count.length <= 3 ? 200 : count.length <= 5 ? 160 : 124;
  const stats = [
    ...(moved ? [{ value: distanceLabel(card.distanceMeters, labels.locale), label: labels.distance }] : []),
    { value: durationLabel(card.durationSec), label: labels.time },
    ...(speed ? [{ value: speed, label: labels.mode || labels.speed }] : []),
  ];
  const left = (
    <Column>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Brand logo={56} word={40} />
        <div
          style={{
            display: "flex",
            fontFamily: "Barlow",
            fontWeight: 600,
            fontSize: 22,
            color: OG.sub,
            maxWidth: 300,
            overflow: "hidden",
          }}
        >
          {card.username ? `@${card.username}` : labels.player}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            fontFamily: "BarlowC",
            fontWeight: 800,
            fontSize: countSize,
            lineHeight: 0.8,
            color: OG.orange,
          }}
        >
          {count}
        </div>
        <div
          style={{
            display: "flex",
            fontFamily: "BarlowC",
            fontWeight: 800,
            fontSize: 44,
            lineHeight: 1,
            marginTop: 14,
          }}
        >
          {labels.blocks}
        </div>
        <div
          style={{
            display: "flex",
            fontFamily: "Barlow",
            fontSize: 24,
            color: OG.sub,
            marginTop: 10,
          }}
        >
          {labels.place || labels.tagline}
        </div>
      </div>
      <StatRow items={stats} size={40} />
    </Column>
  );
  return (
    <CardFrame
      left={left}
      right={
        <MapPanel
          svg={
            shape
              ? runMapSvg(inner.width, inner.height, shape)
              : // Nothing left to draw (a block captured standing still): the
                // board the site card shows, without its route, so the half
                // is never empty and shows no blocks the run did not take.
                sampleMapSvg(inner.width, inner.height, 24, false)
          }
          width={PANEL.width}
          height={PANEL.height}
        />
      }
    />
  );
}
