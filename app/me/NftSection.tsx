"use client";

import { MkMore } from "@/app/MkMore";
import { groupNumber } from "@/lib/formatNumber";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import {
  type StealCounts,
  type TokenStatus,
  useMintTokens,
} from "@/lib/wallet/useMintTokens";

/**
 * Runs settle on-chain as records in one approval (Hexes v2). Here the player
 * can turn their recorded blocks into NFTs, paying the fee themselves. Hidden
 * until the chain's Hexes contract records.
 *
 * MiniPay refused `mintTokens` with "Permission denied" whatever the batch
 * size (all 37 attempts from 14 players on 22 Oct 2026, 1 to 700 blocks),
 * while `claimRun` on the same contract went through, so the button was
 * replaced by a note there. MiniPay allowlisted the function on 28 Oct and
 * the note is gone: every wallet gets the button again. Nothing had exercised
 * the allowlist while the note was up, so the first real mint is the proof:
 * watch `nft_mint_confirmed` against `nft_mint_failed`.
 */
/** The quoted dollar cost for a batch, or null when the chain was unreadable. */
function priceOf(status: TokenStatus, count: number): number | null {
  return status.quotes.find((q) => q.count === count)?.usd ?? null;
}

/**
 * "Make 586 blocks NFTs · ~$0.31". The price is appended rather than
 * baked into the string so a failed quote simply leaves the old wording,
 * instead of a button that says "about $null".
 */
function label(
  template: string,
  count: number,
  usd: number | null,
  locale: string,
): string {
  const base = template.replace("{count}", groupNumber(count, locale));
  if (usd === null) return base;
  return `${base} · ~$${usd.toFixed(2)}`;
}

export function NftSection({ address }: { address: `0x${string}` | null }) {
  const { t, locale } = useLocale();
  const { status, state, mint, mintFree, freeToday, lastMinted } =
    useMintTokens(address);
  if (!address || !status?.enabled) return null;
  const others = (status.others ?? []).filter(
    (w) => w.tokens > 0 || w.recorded > 0,
  );
  // With Hexes v4 on, blocks whose NFT is ready to move here are converted by
  // the same button, so they count with the recorded ones (one number for one
  // action). Blocks still waiting out the hold count only in the total.
  const convertible =
    status.recorded + (status.steal && !status.steal.movesPaused ? status.steal.ready : 0);
  if (convertible === 0 && status.tokens === 0 && others.length === 0 && !status.steal?.lostHeld) {
    return null;
  }
  // Blocks from runs not claimed yet are on no chain, in any wallet.
  const unrecorded =
    (status.unrecorded ?? 0) +
    (status.others ?? []).reduce((sum, w) => sum + w.unrecorded, 0);
  const total =
    status.tokens +
    convertible +
    (status.steal?.waiting ?? 0) +
    unrecorded +
    others.reduce((sum, w) => sum + w.tokens + w.recorded, 0);
  const otherLeft = others.reduce((sum, w) => sum + w.recorded, 0);
  // "Your other wallet" with one, "another wallet of yours" with several.
  const many = others.length > 1;

  const busy =
    state === "fetching-voucher" ||
    state === "sending" ||
    state === "confirming";

  return (
    <div className="flex flex-col gap-2 px-4 py-3 text-sm">
      <p className="text-center text-xs font-semibold text-mk-text">
        {t("me.nfts.header")}
      </p>
      {/* One wallet's count sat under a profile that counts every wallet
          of the player's, so the two numbers disagreed. Each wallet gets
          its lines and the total at the bottom is the profile's number. */}
      <ul className="flex flex-col gap-1.5 text-left">
        <Line
          n={status.tokens + (status.steal?.lostHeld ?? 0)}
          label={t("me.nfts.row.tokens")}
          locale={locale}
        />
        {convertible > 0 && (
          <Line
            n={convertible}
            label={t("me.nfts.row.recorded")}
            locale={locale}
          />
        )}
        {others.map((w) => (
          <li key={w.address} className="flex flex-col gap-1.5">
            <ul className="flex flex-col gap-1.5">
              {w.tokens > 0 && (
                <Line
                  n={w.tokens}
                  label={t(
                    many
                      ? "me.nfts.row.tokensAnother"
                      : "me.nfts.row.tokensOther",
                  )}
                  locale={locale}
                />
              )}
              {w.recorded > 0 && (
                <Line
                  n={w.recorded}
                  label={t(
                    many
                      ? "me.nfts.row.recordedAnother"
                      : "me.nfts.row.recordedOther",
                  )}
                  locale={locale}
                />
              )}
            </ul>
            <p className="pl-[5.125rem] text-xs leading-tight break-all text-mk-sub">
              {w.address}
            </p>
          </li>
        ))}
        {unrecorded > 0 && (
          <Line
            n={unrecorded}
            label={t("me.nfts.row.unrecorded")}
            locale={locale}
          />
        )}
        <li className="mt-0.5 flex items-baseline gap-2.5 border-t border-mk-line pt-2">
          <span className="mk-num w-[4.5rem] shrink-0 text-right text-xl leading-none text-mk-text">
            {groupNumber(total, locale)}
          </span>
          <span className="text-sm font-semibold text-mk-text">
            {t("me.nfts.row.total")}
          </span>
        </li>
      </ul>
      {status.steal && (
        <StealNotes steal={status.steal} t={t} locale={locale} />
      )}
      {otherLeft > 0 && (
        <p className="text-xs leading-snug text-mk-sub">
          {t("me.nfts.row.recordedOtherHint")}
        </p>
      )}

      {status.nextBatch > 0 ? (
        <>
          <MkMore
            variant="note"
            line={t("me.nfts.explainShort")}
            more={t("me.nfts.explain")}
          />
          {freeToday > 0 ? (
            // No balance for the fee: the relayer mints up to 100 a day.
            <>
              <button
                onClick={() => void mintFree()}
                disabled={busy}
                className="mk-btn mk-btn-sm mk-btn-ink mx-auto px-6 disabled:opacity-60"
              >
                {state === "sending"
                  ? t("me.nfts.minting")
                  : t(
                      freeToday === 1
                        ? "me.nfts.mintFree.one"
                        : "me.nfts.mintFree",
                    ).replace(
                      "{count}",
                      groupNumber(freeToday, locale),
                    )}
              </button>
              <p className="text-center text-[13px] text-mk-sub">
                {t("me.nfts.freeNote")}
              </p>
            </>
          ) : (
            <>
              <button
                onClick={() => void mint()}
                disabled={busy}
                className="mk-btn mk-btn-sm mk-btn-ink mx-auto px-6 disabled:opacity-60"
              >
                {state === "sending" || state === "fetching-voucher"
                  ? t("me.nfts.minting")
                  : state === "confirming"
                    ? t("me.nfts.confirming")
                    : label(
                        t(
                          status.nextBatch === 1
                            ? "me.nfts.mint.one"
                            : "me.nfts.mint",
                        ),
                        status.nextBatch,
                        priceOf(status, status.nextBatch),
                        locale,
                      )}
              </button>
              {status.smallBatch !== null && (
                <button
                  onClick={() => void mint(status.smallBatch ?? undefined)}
                  disabled={busy}
                  className="mx-auto text-xs text-mk-sub underline underline-offset-2 disabled:opacity-60"
                >
                  {label(
                    t("me.nfts.mintSmall"),
                    status.smallBatch,
                    priceOf(status, status.smallBatch),
                    locale,
                  )}
                </button>
              )}
              {status.plan &&
                status.plan.signatures > 1 &&
                (() => {
                  const plan = status.plan;
                  const fill = (s: string) =>
                    s
                      .replace("{count}", groupNumber(convertible, locale))
                      .replaceAll(
                        "{signatures}",
                        groupNumber(plan.signatures, locale),
                      )
                      .replace("{max}", groupNumber(status.maxPerTx, locale));
                  // The price stays in plain sight; only the batching goes
                  // behind the tap (Design, short line + tap for more).
                  return plan.usd === null ? (
                    <p className="text-center text-[13px] text-mk-sub">
                      {fill(t("me.nfts.planNoPrice"))}
                    </p>
                  ) : (
                    <MkMore
                      variant="note"
                      line={fill(
                        t("me.nfts.planShort").replace(
                          "{usd}",
                          plan.usd.toFixed(2),
                        ),
                      )}
                      more={fill(t("me.nfts.plan"))}
                    />
                  );
                })()}
            </>
          )}
        </>
      ) : (
        otherLeft === 0 &&
        unrecorded === 0 &&
        // Stolen blocks waiting on a paused move are not NFTs yet (QA, PR 867).
        !(status.steal?.movesPaused && status.steal.ready > 0) && (
          <p className="text-center text-xs text-mk-sub">
            {t("me.nfts.allMinted")}
          </p>
        )
      )}

      {state === "done" && lastMinted > 0 && (
        <p className="text-center text-xs text-mk-guard-text">
          {t(lastMinted === 1 ? "me.nfts.done.one" : "me.nfts.done").replace(
            "{count}",
            groupNumber(lastMinted, locale),
          )}
        </p>
      )}
      {/* Said in both cases. With free mints left the button above quietly
          became "mint 100 for free" and nothing said the paid mint had been
          refused: a wallet that asked, failed, and a screen that looked the
          same (26 Nov 2026). */}
      {state === "no_fee" && (
        <p role="status" className="text-center text-xs text-mk-danger">
          {freeToday > 0
            ? t("me.nfts.noFeeFree").replace(
                "{count}",
                groupNumber(freeToday, locale),
              )
            : t("me.nfts.noFee")}
        </p>
      )}
      {state === "refused" && (
        <p className="text-center text-xs text-mk-warn-text">
          {t("me.nfts.refused")}
        </p>
      )}
      {state === "error" && (
        <p className="text-center text-xs text-mk-danger">{t("me.nfts.error")}</p>
      )}
      {state === "paused" && (
        <p className="text-center text-[13px] text-mk-warn-text">
          {t("me.nfts.steal.paused")}
        </p>
      )}
      {state === "outdated" && (
        <p className="text-center text-[13px] text-mk-warn-text">
          {t("me.nfts.outdated")}
        </p>
      )}
    </div>
  );
}

/** A count and what it counts, the numbers in one column so they add up. */
function Line({
  n,
  label,
  locale,
}: {
  n: number;
  label: string;
  locale: "en" | "es";
}) {
  return (
    <li className="flex items-baseline gap-2.5">
      <span className="mk-num w-[4.5rem] shrink-0 text-right text-lg leading-none text-mk-text">
        {groupNumber(n, locale)}
      </span>
      <span className="text-sm text-mk-sub">{label}</span>
    </li>
  );
}

/**
 * Hexes v4 notes (B116), only when the server sends `steal` (flag on): NFTs
 * this wallet holds for blocks the player lost, and blocks of theirs whose
 * NFT sits in another wallet. One short line each, the why behind the tap.
 */
function StealNotes({
  steal,
  t,
  locale,
}: {
  steal: StealCounts;
  t: (key: TranslationKey) => string;
  locale: string;
}) {
  const d = String(steal.holdDays);
  const elsewhere = steal.ready + steal.waiting;
  const date = steal.nextReadyAt
    ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
        new Date(steal.nextReadyAt),
      )
    : null;
  const more: string[] = [];
  if (steal.ready > 0)
    more.push(
      steal.movesPaused
        ? t("me.nfts.steal.paused")
        : t(steal.ready === 1 ? "me.nfts.steal.ready.one" : "me.nfts.steal.ready").replace(
            "{r}",
            groupNumber(steal.ready, locale),
          ),
    );
  if (steal.waiting > 0 && date) {
    const key: TranslationKey =
      steal.ready > 0
        ? steal.waiting === 1
          ? "me.nfts.steal.waiting.one"
          : "me.nfts.steal.waiting"
        : steal.waiting === 1
          ? "me.nfts.steal.waitingAll.one"
          : "me.nfts.steal.waitingAll";
    more.push(t(key).replace("{date}", date).replace("{d}", d));
  }
  return (
    <div className="flex flex-col">
      {steal.lostHeld > 0 && (
        <MkMore
          variant="inline"
          line={t(
            steal.lostHeld === 1 ? "me.nfts.lost.line.one" : "me.nfts.lost.line",
          ).replace("{n}", groupNumber(steal.lostHeld, locale))}
          more={t("me.nfts.lost.more").replace("{d}", d)}
        />
      )}
      {elsewhere > 0 && (
        <MkMore
          variant="inline"
          line={t(
            elsewhere === 1 ? "me.nfts.steal.line.one" : "me.nfts.steal.line",
          ).replace("{n}", groupNumber(elsewhere, locale))}
          more={more.join(" ")}
        />
      )}
    </div>
  );
}
