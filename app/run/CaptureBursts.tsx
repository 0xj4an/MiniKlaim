"use client";

import type { CSSProperties } from "react";
import { useLocale } from "@/lib/i18n";
import { HEX_COLORS } from "@/lib/map/hexColors";

/**
 * One thing that just happened to the player's blocks: blocks captured,
 * blocks reinforced, blocks attacked.
 */
export type CaptureBurst = {
  id: number;
  kind: "new" | "stolen" | "reinforced" | "attacked";
  count: number;
  /**
   * The lowest and highest level the attacked blocks were left at. Says
   * how far they are from being taken: a block at level 1 falls on the
   * next pass.
   */
  left?: { min: number; max: number };
  /** Highest block level reached by a reinforce in this answer, if known. */
  level?: number;
  /**
   * The answer carried a queue (it followed a failed upload, or brought more
   * blocks than one step can). Captioned, so a jump from "+1" to "+20" says
   * what it is.
   */
  late?: boolean;
};

// The same meaning as on the map (lib/map/hexColors.ts): orange is a
// capture, green a reinforce, rival pink a block taken from someone. Text
// shades of the tokens, so the number holds up inside its surface rim.
const COLOR: Record<CaptureBurst["kind"], string> = {
  new: "var(--mk-orange-text)",
  // Its own color: a block taken from someone is the event of a run, and
  // in red it was the same "+1" as an empty block (0xj4an, 14 Nov 2026).
  stolen: "var(--mk-rival-text)",
  reinforced: HEX_COLORS.reinforced,
  attacked: "var(--mk-text)",
};

/**
 * A number that pops over the map and is gone in a second.
 *
 * The counters in the banner tell the player the total. They do not tell
 * the player that the step they just took did something, and a reinforce
 * in particular changed a number nobody was looking at. Each answer from
 * the server now throws one number per kind of action it carried: "+3" for
 * new blocks, "+1" for a reinforce with the level it reached, "-2" for
 * attacks, each a level taken off someone else's block.
 *
 * Nothing here stays on screen or takes a tap: it sits over the map with
 * pointer events off and removes itself.
 *
 * Decorative for assistive tech: the capture line is the status region,
 * and announcing both would say everything twice.
 */
export function CaptureBursts({ bursts }: { bursts: CaptureBurst[] }) {
  const { t } = useLocale();
  if (bursts.length === 0) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-[34%] z-30 h-0"
    >
      {bursts.map((b) => {
        // One lane per kind, so the numbers from a single answer land side
        // by side instead of on top of each other: stolen, new and
        // reinforced in a row, the attack centered on a row of its own.
        //
        // The attack's caption is the long one ("now level 1-3"). It used
        // to be the leftmost of four lanes 84 px apart, which on a 360 px
        // phone put its center 54 px from the edge and cut the caption
        // off, and cut the reinforce's ring off on the other side. The
        // level a block is left at is the point of the burst.
        const slot =
          b.kind === "stolen" ? -1 : b.kind === "reinforced" ? 1 : 0;
        const style = {
          "--dx": `calc(${slot} * min(100px, 28vw))`,
          "--rot": `${b.kind === "attacked" ? -3 : slot * 4}deg`,
          "--c": COLOR[b.kind],
          color: COLOR[b.kind],
          ...(b.kind === "attacked" ? { marginTop: -80 } : {}),
        } as CSSProperties;
        const caption =
          b.kind === "reinforced"
            ? b.level
              ? t("run.burst.level").replace("{l}", String(b.level))
              : t("run.burst.reinforced")
            : b.kind === "attacked"
              ? b.left
                ? t("run.burst.left").replace(
                    "{l}",
                    b.left.min === b.left.max
                      ? String(b.left.min)
                      : `${b.left.min}-${b.left.max}`,
                  )
                : t("run.burst.attacked")
              : b.kind === "stolen"
                ? t("run.burst.stolen")
                : b.late
                ? t("run.burst.saved")
                : null;
        return (
          <div key={b.id} className="capture-burst" style={style}>
            <span className="capture-burst-ring" />
            <span className="capture-burst-number">
              {b.kind === "attacked" ? "-" : "+"}
              {b.count}
            </span>
            {caption && (
              <span className="capture-burst-caption">{caption}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
