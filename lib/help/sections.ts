import { COUNT_DAYS, COUNT_WINDOW_DAYS } from "@/lib/crew/rules";
import type { TranslationKey } from "@/lib/i18nDict";
import { GROUP_TARGET, NOVICE_MAX_BLOCKS, PODIUM } from "@/lib/league/rules";
import { DECAY_DAYS, MAX_STRENGTH } from "@/lib/runs/hexStrength";
import { DECLARED_MAX_KMH } from "@/lib/runs/moveMode";

/**
 * What the Help page asks and answers, in order. Numbers in the answers are
 * placeholders filled from the rules that enforce them, so a changed limit
 * changes the page too.
 */
export type HelpItem = { q: TranslationKey; a: TranslationKey };
export type HelpSection = { title: TranslationKey; items: HelpItem[] };

export const HOW_TO_STEPS = [
  "about.howTo.step1",
  "about.howTo.step2",
  "about.howTo.step3",
  "about.howTo.step4",
  "about.howTo.step5",
  "about.howTo.step6",
] as const satisfies readonly TranslationKey[];

/** `hexesV4`: the contract upgrade is live (lib/onchain/hexesV4). */
export function helpSections(hexesV4: boolean): HelpSection[] {
  return [
    {
      title: "about.faq.group.blocks",
      items: [
        { q: "about.faq.lose.q", a: "about.faq.lose.a" },
        { q: "about.faq.level.q", a: "about.faq.level.a" },
        { q: "about.faq.daily.q", a: "about.faq.daily.a" },
        { q: "about.faq.speed.q", a: "about.faq.speed.a" },
        { q: "about.faq.plane.q", a: "about.faq.plane.a" },
        { q: "about.faq.gps.q", a: "about.faq.gps.a" },
      ],
    },
    {
      title: "about.faq.group.cost",
      items: [
        { q: "about.faq.cost.q", a: "about.faq.cost.a" },
        { q: "about.faq.record.q", a: "about.faq.record.a" },
        { q: "about.faq.limit.q", a: "about.faq.limit.a" },
        { q: "about.faq.nft.q", a: "about.faq.nft.a" },
        ...(hexesV4
          ? ([
              { q: "about.faq.nftTaken.q", a: "about.faq.nftTaken.v4.a" },
              { q: "about.faq.nftWait.q", a: "about.faq.nftWait.a" },
            ] as const)
          : ([{ q: "about.faq.nftTaken.q", a: "about.faq.nftTaken.a" }] as const)),
        { q: "about.faq.badge.q", a: "about.faq.badge.a" },
      ],
    },
    {
      title: "about.faq.group.compete",
      items: [
        { q: "about.faq.league.q", a: "about.faq.league.a" },
        { q: "about.faq.challenge.q", a: "about.faq.challenge.a" },
        { q: "about.faq.crew.q", a: "about.faq.crew.a" },
        { q: "about.faq.rest.q", a: "about.faq.rest.a" },
      ],
    },
    {
      title: "about.faq.group.safety",
      items: [
        { q: "about.faq.wallet.q", a: "about.faq.wallet.a" },
        { q: "about.faq.safe.q", a: "about.faq.safe.a" },
      ],
    },
  ];
}

/** The limits only the server knows, passed down by the page. */
export type HelpLimits = {
  /** Blocks a day recorded free for one wallet. */
  cap: number;
  nfts: number;
  badges: number;
  planeKm: number;
};

/** Every number an answer can use, by its placeholder. */
export function helpValues(limits: HelpLimits): Record<string, number> {
  return {
    ...limits,
    maxLevel: MAX_STRENGTH,
    decayDays: DECAY_DAYS,
    foot: DECLARED_MAX_KMH.foot,
    bike: DECLARED_MAX_KMH.bike,
    boat: DECLARED_MAX_KMH.boat,
    bus: DECLARED_MAX_KMH.bus,
    car: DECLARED_MAX_KMH.car,
    train: DECLARED_MAX_KMH.train,
    moto: DECLARED_MAX_KMH.moto,
    horse: DECLARED_MAX_KMH.horse,
    group: GROUP_TARGET,
    podium: PODIUM,
    rookieMax: NOVICE_MAX_BLOCKS,
    crewDays: COUNT_DAYS,
    crewWindow: COUNT_WINDOW_DAYS,
  };
}
