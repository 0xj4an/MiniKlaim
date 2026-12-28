"use client";

import { Icon } from "@/app/Icon";
import { useEffect } from "react";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import { nextStreakBadge } from "@/lib/runs/streakMath";
import { useUserStats } from "@/lib/wallet/useUserStats";

/**
 * Day streak under the run summary: how many days in a row the player has
 * had a run that counts (a new block, or real movement over their own
 * blocks), and what tomorrow's run gets them. The streak is the
 * reason to come back on day 2, so it shows where the run ends, not only on
 * the profile.
 */
export function StreakNote({
  address,
  countedThisRun,
}: {
  address: string | null;
  countedThisRun: boolean;
}) {
  const { t } = useLocale();
  const stats = useUserStats(address);
  const streak = stats?.streak ?? 0;

  useEffect(() => {
    if (stats) track("streak_shown", { streak, counted: countedThisRun });
  }, [stats, streak, countedThisRun]);

  if (!address || !stats) return null;

  // A run that captured nothing does not break a streak that is already
  // alive: the player still has the rest of the day. Telling them to
  // "start a streak" while they are seven days in reads as having lost it,
  // which is exactly what a run with no GPS fix produced on 2 Nov 2026:
  // `streak_shown` fired twice with streak 7 and counted false, and the
  // screen said start one. Only a player with no streak is starting one.
  if (streak === 0) {
    return (
      <p className="mk-well w-full px-3 py-2 text-[13px] leading-snug text-mk-sub">
        {t("run.streak.start")}
      </p>
    );
  }

  if (!countedThisRun) {
    return (
      <div className="mk-well w-full px-3 py-2">
        <p className="text-[15px] leading-tight font-medium text-mk-text">
          <Icon name="fire" className="mr-1 inline h-4 w-4 align-[-3px] text-mk-orange-text" />
          {t(streak === 1 ? "run.streak.today.one" : "run.streak.today").replace(
            "{n}",
            String(streak),
          )}
        </p>
        <p className="mt-0.5 text-[13px] leading-snug text-mk-sub">
          {t("run.streak.keepAlive")}
        </p>
      </div>
    );
  }

  const tomorrow = streak + 1;
  const badgeDay = nextStreakBadge(streak);
  const next = (badgeDay === tomorrow ? t("run.streak.nextBadgeShort") : t("run.streak.nextShort"))
    .replaceAll("{m}", String(tomorrow));

  return (
    <div className="mk-well min-w-0 flex-1 px-3 py-2">
      <p className="text-[15px] leading-tight font-medium text-mk-text">
        <Icon name="fire" className="mr-1 inline h-4 w-4 align-[-3px] text-mk-orange-text" />
          {t(streak === 1 ? "run.streak.today.one" : "run.streak.today").replace(
            "{n}",
            String(streak),
          )}
      </p>
      <p className="mt-0.5 text-[13px] leading-snug text-mk-sub">{next}</p>
    </div>
  );
}
