"use client";

import { useEffect, useRef } from "react";
import { CrewInviteButtons } from "@/app/CrewPieces";
import { track } from "@/lib/analytics";
import { groupNumber } from "@/lib/formatNumber";
import { useLocale } from "@/lib/i18n";
import { useCrew } from "@/lib/crew/useCrew";
import {
  COUNT_DAYS,
  type CrewMember,
  type MemberOf,
  type OwnCrew,
  crewCardView,
  sortMembers,
  withCountRule,
} from "@/lib/crew/view";

/**
 * "Your crew" on /me (B016 v1). Draws nothing until GET /api/crew answers,
 * and nothing at all while crews are closed to this player (404 launch
 * gate) or the phone holds no owner key (403). The rank is the recruiter's
 * live place, private: only this card shows it. A held crew only reads
 * "Under review", never why.
 */
export function CrewSection({
  address,
  username,
}: {
  address: string | null;
  username: string | null;
}) {
  const { t } = useLocale();
  const { data } = useCrew(address);
  const view = crewCardView(data);

  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || view.kind === "hidden") return;
    shown.current = true;
    track("crew_card_shown", {
      kind: view.kind,
      ...(view.kind === "crew"
        ? { under_review: view.crew.underReview, invited: view.crew.invited }
        : {}),
    });
  }, [view]);

  if (view.kind === "hidden") return null;

  return (
    <section className="flex flex-col gap-3 mk-flat px-4 py-3">
      <p className="text-center text-xs text-mk-sub">{t("crew.title")}</p>

      {view.kind === "crew" && <OwnCrewBody crew={view.crew} />}

      {view.kind === "empty" && (
        <p className="text-center text-sm leading-snug text-mk-text [text-wrap:balance]">
          {withCountRule(t("crew.empty"))}
        </p>
      )}

      {username && (
        <CrewInviteButtons username={username} surface="me" />
      )}

      {(view.kind === "member" ||
        (view.kind === "crew" && view.memberOf)) && (
        <MemberOfLine
          memberOf={view.kind === "member" ? view.memberOf : view.memberOf!}
          divided={view.kind === "crew"}
        />
      )}
    </section>
  );
}

function OwnCrewBody({ crew }: { crew: OwnCrew }) {
  const { t, locale } = useLocale();
  const members = sortMembers(crew.members);
  return (
    <>
      {crew.underReview ? (
        <div className="mk-well flex flex-col gap-0.5 px-3 py-2 text-center">
          <p className="text-sm font-semibold text-mk-text">{t("crew.review")}</p>
          <p className="text-[13px] leading-snug text-mk-sub">
            {t("crew.review.body")}
          </p>
        </div>
      ) : (
        <div className="flex items-end justify-between gap-3">
          <div className="flex flex-col">
            <span className="mk-num text-[2.25rem] leading-none text-mk-orange-text">
              {groupNumber(crew.score, locale)}
            </span>
            <span className="mt-1 text-xs text-mk-sub">{t("crew.score")}</span>
          </div>
          {crew.rank !== null && (
            <div className="flex flex-col items-end text-right">
              <span className="text-sm font-semibold whitespace-nowrap text-mk-text">
                {t("crew.rank")
                  .replace("{rank}", groupNumber(crew.rank, locale))
                  .replace("{crews}", groupNumber(crew.crews, locale))}
              </span>
              <span className="text-[12px] text-mk-sub">
                {t("crew.rank.private")}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-0.5 text-center">
        <p className="text-[13px] font-medium text-mk-text">
          {(["invited", "counted", "pending"] as const)
            .map((k) =>
              t(
                crew[k] === 1
                  ? (`crew.counts.${k}.one` as const)
                  : (`crew.counts.${k}` as const),
              ).replace("{n}", groupNumber(crew[k], locale)),
            )
            .join(", ")}
        </p>
        <p className="text-[12px] text-mk-sub">{withCountRule(t("crew.counts.hint"))}</p>
      </div>

      {members.length > 0 && (
        <ul className="flex flex-col divide-y divide-mk-line rounded-md border border-mk-line bg-mk-surface">
          {members.map((m, i) => (
            <MemberRow key={`${m.name ?? "anon"}-${m.joinedAt}-${i}`} m={m} />
          ))}
        </ul>
      )}
    </>
  );
}

function MemberRow({ m }: { m: CrewMember }) {
  const { t, locale } = useLocale();
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
      <span
        className={`min-w-0 truncate ${m.name ? "font-semibold text-mk-text" : "text-mk-sub"}`}
      >
        {m.name ? `@${m.name}` : t("crew.runner")}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs whitespace-nowrap">
        <span className="text-mk-sub">
          {t("crew.member.blocks").replace("{n}", groupNumber(m.weekBlocks, locale))}
        </span>
        {m.counted ? (
          <span className="rounded-full bg-mk-guard-tint px-2 py-0.5 font-semibold text-mk-guard-text">
            {t("crew.member.counts")}
          </span>
        ) : (
          <span className="rounded-full bg-mk-well px-2 py-0.5 font-semibold text-mk-sub">
            {t("crew.member.days")
              .replace("{n}", String(Math.min(m.memberDays, COUNT_DAYS)))
              .replace("{need}", String(COUNT_DAYS))}
          </span>
        )}
      </span>
    </li>
  );
}

function MemberOfLine({
  memberOf,
  divided,
}: {
  memberOf: MemberOf;
  divided: boolean;
}) {
  const { t } = useLocale();
  return (
    <div
      className={`flex flex-col gap-0.5 text-center ${divided ? "border-t border-mk-line pt-3" : ""}`}
    >
      <p className="text-sm font-semibold text-mk-text">
        {t("crew.memberOf").replace(
          "{name}",
          memberOf.recruiter ? `@${memberOf.recruiter}` : t("crew.runner"),
        )}
      </p>
      {!memberOf.counted && (
        <p className="text-[12px] text-mk-sub">{withCountRule(t("crew.memberOf.pending"))}</p>
      )}
    </div>
  );
}
