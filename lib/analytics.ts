"use client";

import posthog, { type PostHog } from "posthog-js";
import type { MoveMode } from "@/lib/runs/moveMode";
import type { RefSrc } from "@/lib/client/ref";
import { clientWalletHost } from "@/lib/client/walletHost";
import {
  isBrowserNoise,
  isWalletBridgeRejection,
} from "@/lib/errors/browserNoise";
import { createLogger } from "@/lib/logger";

import { replaySampled } from "@/lib/replaySample";
import { scrubUrl } from "@/lib/scrubUrl";
const log = createLogger("analytics");

// Typed event catalog. Adding a new event = adding an entry here. Everything
// in the app that fires analytics goes through track(), so the union is the
// source of truth for what shows up in PostHog. Property naming: snake_case,
// noun-first, past tense verb ("run_finished" not "finish_run"), booleans
// prefixed with is_/has_. Keep property sets small (<10) and avoid PII.
/**
 * Where the guided GPS wait opened: "start" is Start tapped without a fix
 * (B092), "finish" is Finish tapped on a first run that has no fix and no
 * block yet (C2, week plan 2026-12-28).
 */
export type GpsWaitVia = "start" | "finish";

type EventMap = {
  // Auth / onboarding.
  wallet_connected: {
    env: "minipay" | "farcaster" | "metamask" | "browser" | "other";
    chain_id: number;
    is_first_time: boolean;
  };
  wallet_disconnected: Record<string, never>;
  wrong_chain_detected: { current_chain_id: number; expected_chain_id: number };
  username_picked: { length: number; is_first_time: boolean };
  username_changed: { length: number };
  /**
   * Wallet linking, instrumented end to end.
   *
   * `wallet_linked` was declared here and fired from nowhere, and the rest of
   * the funnel did not exist at all. So the question "is linking used?" came
   * back as zero events, and on 31 Oct that was read as "nobody uses it"
   * (P67). It was not an answer, it was the absence of one: there was no way
   * to tell a player who never saw the panel from one who saw it and walked
   * away. `link_prompt_shown` is the one that settles that, which is why it
   * is here even though it fires on a render and not on an action.
   */
  link_prompt_shown: Record<string, never>;
  link_code_generated: { chain: string };
  /** The server would not make a code: this phone has no owner key for the wallet. */
  link_code_refused: { chain: string };
  link_redeem_started: { chain: string };
  wallet_linked: { linked_chain_id: number };
  /**
   * Why a redeem did not finish. The stages are distinct problems and the
   * fix for each is different: `wallet` is the player declining or the wallet
   * failing to send, `pending` is our backend never seeing the receipt after
   * five tries, and `rejected` is the backend refusing the code.
   * `precheck` is /api/link/check refusing the code (404 or 409) before
   * the tx, so the player never paid the fee.
   */
  link_redeem_failed: {
    reason:
      | "user_cancelled"
      | "permission_denied"
      | "wallet"
      | "rejected"
      | "pending"
      | "threw"
      | "precheck"
      | "rate_limited";
    status?: number;
    /**
     * The wallet's own words and JSON-RPC code, on the stages where the wallet
     * is what failed. `wallet` kept firing next to `permission_denied` on
     * 9 Nov and the bucket alone could not say what it held.
     */
    message?: string;
    code?: string;
  };
  // Onboarding is a single static 3-step card, so there is nothing to page
  // through. Only fire on dismiss with the exit path so we can tell engaged
  // users (tapped the CTA) from disengaged (clicked the backdrop).
  /** B050: the "claim your badge to enter" chip on the challenge card or sheet. */
  challenge_badge_nudge_tapped: { badgeId: number; surface: "card" | "sheet" };
  onboarding_completed: {
    via: "cta" | "backdrop";
    /** Where the welcome button led: the map, or back to home. */
    to: "run" | "home";
    /** The player arrived through a shared link carrying ?ref=. */
    ref?: boolean;
  };
  /** The server recorded who referred this new player. */
  /** `source`: a shared link (with its `src`) or an @name typed in the invite field. */
  referral_saved: { src?: RefSrc; source: "link" | "code" };
  /**
   * The invite field on Tu (who invited you, as an @name) was sent. The name
   * is not sent; `result` is the answer: saved, not saved (one answer for
   * every refusal, on purpose), too many tries, phone not proven, or failed.
   */
  referral_code_entered: {
    result: "saved" | "not-saved" | "rate-limited" | "proof-needed" | "error";
  };
  /**
   * An app load that came through "Open in MiniPay" on a shared page
   * (?via=handoff), to count the handoffs that arrive. `in_minipay`: it
   * opened inside MiniPay, not in another browser.
   */
  minipay_handoff_opened: {
    page: "run" | "profile" | "crew" | "other";
    has_ref: boolean;
    in_minipay: boolean;
  };
  /**
   * The play button on a public shared page (/r run, /p profile). `target`
   * says where it went: into MiniPay from outside, or home inside it. `ref`:
   * the page was opened from a link that carries a sharer.
   */
  share_cta_tapped: {
    page: "run" | "profile" | "crew";
    target: "minipay" | "home";
    ref: boolean;
  };
  /** Crew v1 (B016): what the /me crew card showed. */
  crew_card_shown: {
    kind: "empty" | "crew" | "member";
    under_review?: boolean;
    invited?: number;
  };
  /**
   * Invite (WhatsApp, else share sheet, else copy) or Post on X, and where
   * it was tapped.
   * action "copy" is the old copy-only Invite, before B016-share.
   */
  crew_invite_tapped: {
    surface: "home" | "me" | "run_summary" | "challenge_win";
    /**
     * invite: the Invite button (method sheet, picker for our own sheet, or
     * name when the name step opened first). dest: a destination in our own
     * sheet (method opened, copied or none). x: Post on X.
     */
    action: "invite" | "dest" | "copy" | "x";
    method: "copied" | "intent" | "sheet" | "picker" | "name" | "opened" | "none";
    /** Our own sheet's destination (B016-share-3). */
    dest?: "wa" | "tg" | "x" | "fb" | "copy";
    /** Whether the browser had navigator.share when Invite was tapped. */
    share_api?: boolean;
  };
  /** The public Top crews board on /stats was drawn. */
  crew_board_shown: { crews: number };
  /** Move mode chosen on /run, and whether this wallet has run before. */
  run_mode_picked: { mode: string; first_run: boolean };
  /**
   * B092 guided GPS wait, opened by Start without an accurate fix (it
   * replaced first_run_coach and the 12 s disabled Start). `acc` is metres
   * in 5 m steps, null before any fix; `ms` is time since it opened.
   */
  gps_wait_shown: { acc: number | null; first_run: boolean; via?: GpsWaitVia };
  gps_wait_ready: { ms: number; acc: number | null; via?: GpsWaitVia };
  /** via "finish": the player ended the run with no blocks anyway. */
  gps_wait_anyway: { ms: number; acc: number | null; via?: GpsWaitVia };
  /** via "finish": the player chose to keep looking (the run goes on). */
  gps_wait_cancel: { ms: number; via?: GpsWaitVia };
  /**
   * Once per /run visit: the first unmet Start condition when the player
   * tapped the disabled button (`tap`) or left without starting (`leave`).
   */
  start_blocked_reason: {
    reason: "no_wallet" | "no_location" | "no_mode" | "no_fix";
    waited_ms: number;
    via: "tap" | "leave";
  };
  /** The 29 Oct 2026 outage notice: how the player closed it. */
  recovery_notice_dismissed: { via: "cta" | "later" | "backdrop" };
  /** Day streak shown on the home screen, before they choose to play. */
  home_streak_shown: { streak: number; rest_days?: number; rest_covering?: number };
  // Weekly leagues (B066).
  /** The league card on the home screen, once per page view. */
  league_card_viewed: { level: string; rank: number | null; of: number; dry_run: boolean };
  /** The league screen opened, from the home card or a link. */
  league_board_opened: { level: string; rank: number | null; of: number; from: "card" | "direct" };
  /** The Sunday result sheet shown on Monday. */
  league_result_viewed: { level: string; rank: number | null; of: number; podium: boolean };
  /** "See my badge" tapped on the result sheet. */
  league_badge_tapped: { level: string; rank: number | null };

  // Run lifecycle.
  run_started: {
    mode?: MoveMode;
    /**
     * Whether the phone had an accurate fix when Start was tapped. False is
     * a run that begins blind: 17 of 42 zero-block runs on 10 Nov 2026.
     */
    fix_ready?: boolean;
    /**
     * The "this block will not count" hint on screen when Start was tapped
     * (P149): "used" today already, "owned" at full strength, or "none".
     * Read against the run's blocks to see whether the hint changes anything.
     */
    start_hint?: "used" | "owned" | "none";
  };
  /** The home screen told the player what others took or attacked. */
  loss_notice_shown: { captured: number; attacked: number; players: number };
  /** What the player did with it: went to take them back, or put it off. */
  loss_notice_action: { action: "go" | "later" };
  /** The color legend on the run map was opened, by itself or by the player. */
  run_legend_opened: { auto: boolean };
  // First batch of a run the server refused as too fast for a run on foot.
  run_foot_too_fast: { rejected: number };
  run_mode_too_fast: { rejected: number };
  /** Plane mode dropped ground blocks far from an airport (B114). */
  run_plane_ground_far: { rejected: number };
  run_finished: {
    duration_sec: number;
    blocks: number;
    /**
     * What the capture line said when the player tapped Finish. For a run
     * with zero blocks it is the reason: "searching" is no usable GPS fix,
     * "repeat" a block already acted on today, "acted" a reinforce or an
     * attack and no new block, "owned" a start on a block already held,
     * "ready" a fix but no move. "queued" is blocks still waiting behind a
     * failed upload when the player stopped.
     */
    capture_state?:
      | "queued"
      | "saving"
      | "saved"
      | "acted"
      | "searching"
      | "repeat"
      | "owned"
      | "ready";
    distance_m: number;
    speed_kmh: number;
    move_mode: MoveMode | "none";
    // Hex strength only.
    reinforced?: number;
    damaged?: number;
    // What the map did during the run. See lib/map/refreshBackoff.
    map_orientation?: "north" | "heading";
    map_min_zoom?: number;
    map_max_zoom?: number;
    map_dot_paints?: number;
    map_refreshes?: number;
    map_refresh_errors?: number;
    map_backoffs?: number;
    map_refreshes_skipped?: number;
    map_follow_breaks?: number;
    map_turns?: number;
    map_slowest_paint_ms?: number;
  };
  run_capture_milestone: { hex_count: number };

  // Combined single-approval run settlement (MiniKlaimClaimRouter).
  // A decline is `run_claim_rejected` and is not sponsored in that moment.
  // `run_claim_sponsored` is no balance, a voucher failure, or another tx
  // error. The retry cron still mints runs left unminted.
  /**
   * `attempt` ties this to the `run_claim_phases` that closes the same
   * claim: a start with no matching phases is a claim whose page went away.
   */
  run_claim_started: { path: "router" | "two_tx"; attempt?: string };
  // The voucher endpoint answered non-OK. `status` separates "nothing to
  // settle" (409) from "router not configured" (503) from a server fault.
  run_claim_voucher_failed: { status: number; reason: string };
  run_claim_nothing: Record<string, never>;
  run_claim_submitted: {
    hex_count: number;
    badge_count: number;
    tx_hash: string;
    fee_currency: boolean;
  };
  // The wallet or its provider refused the transaction. `reason` carries the
  // provider's own message, which is the only way to see a method the host
  // wallet declines to sign.
  // MiniPay failed internally but reported it as a rejection. Not a decline.
  run_claim_wallet_error: { reason: string };
  run_claim_rejected: {
    hex_count: number;
    badge_count: number;
    reason: string;
  };
  run_claim_sponsored: { had_badges: boolean; trigger: string };
  /**
   * Over today's sponsor ceiling the claim is kept and minted later by the
   * backlog (B071). Shown as "Minting tomorrow", never as a failure.
   */
  /** `held`: a Trust and Safety hold (B073), not today's sponsor ceiling. */
  claim_deferred: { path: "router" | "two_tx"; trigger?: string; held?: boolean };
  /**
   * The relayer was asked first and handed the claim back, so the player paid
   * after all. `reason` is the server's: `player_can_pay` (the relayer is
   * below its claim floor), `daily_cap` (this wallet's allowance), or an HTTP
   * status. This is the measure of how often a free claim is not free.
   */
  run_claim_player_pays: { reason: string };
  run_claim_failed: { trigger: string };
  /**
   * The pending-claim card found today's free claims used up and showed the
   * cap note instead of a claim button (B030). `source` "pending": freeLeft
   * was 0 on load; "claim_429": a claim came back 429 daily_cap. No wallet.
   */
  run_claim_capped: {
    freeLeft: number;
    freesAt: string | null;
    source: "pending" | "claim_429";
  };
  /** A run finished past today's free limit: the finish sheet sent nothing and opened no wallet; the limit card offers the rest. */
  run_finish_capped: { had_badges: boolean };
  /** The relayer's tx was sent but not mined within the 45 s wait (B084). */
  run_claim_confirming: { had_badges: boolean; trigger: string };
  /** claim-all/voucher needed more than one ask (202 pending, 5xx, lost). */
  run_claim_voucher_waited: { tries: number; waited_ms: number; status: number };
  /**
   * The sponsor's answer was lost (offline, 502/504) or came back as 202
   * (tx out, not mined yet), so the client read the claim status for up to
   * 45 s before showing an error (B081). `result` landed means the error a
   * player used to see was false.
   */
  run_claim_settle_checked: {
    why: string;
    result: "landed" | "deferred" | "unknown";
    waited_ms: number;
  };
  /**
   * One router claim, timed by step: the voucher, the relayer's answer, the
   * wallet sheet. `reached` is the last step it got to, so a claim that the
   * relayer settled stops at "sponsor".
   */
  run_claim_phases: {
    reached: "voucher" | "sponsor" | "wallet" | "submitted";
    voucher_ms: number;
    sponsor_ms: number;
    wallet_ms: number;
    total_ms: number;
    attempt?: string;
  };
  // Signature requested from the finish card. `auto_finish` is the sheet
  // that opens by itself. `button` is a retry after they declined.
  run_summary_claim_tapped: { blocks: number; via: "auto_finish" | "button" };
  /**
   * The NFT offer on the finish card, which the player pays for themselves.
   * `signatures` is how many wallet prompts the plan needs, so the drop-off
   * between one signature and several is measurable.
   */
  run_summary_nft_tapped: {
    pending: number;
    signatures: number;
    /** The smaller batch offered after the wallet could not pay the full one. */
    smaller?: number;
    /** Free NFTs offered when the tap went to the relayer-paid mint (B064). */
    free?: number;
  };
  run_summary_nft_skipped: { pending: number };
  streak_shown: { streak: number; counted: boolean };

  // Badges.
  badge_unlocked: { badge_id: number; badge_name: string };
  // Pending badges shown to the player; `surface` is home | me | run.
  badge_claim_offered: { count: number; surface: string };
  badge_claim_later: { count: number; surface: string };
  badge_claim_started: { count: number; surface?: string };
  badge_claim_confirmed: { count: number; tx_hash: string; surface?: string };
  badge_claim_rejected: { count: number; reason: string; surface?: string };
  badge_claim_failed: { count: number; reason: string; surface?: string };

  // Network & error tracking.
  app_crash: { error: string; digest: string; stack: string };
  // A tab on an old build hit a missing chunk and reloaded itself.
  stale_chunk_reload: { path: string };
  // React failed to remove a <head> tag someone else already removed
  // (MINIKLAIM-T) and the page reloaded itself.
  head_detach_reload: { path: string };
  hexes_refresh_error: { status: number };
  // The server refused or was restarting, and the run map stopped asking
  // for `seconds`. One per pause, where hexes_refresh_error was one per
  // refused request.
  hexes_refresh_backoff: { status: number; seconds: number };
  /**
   * `elapsed_ms` and `online` tell a request that hung until it timed out
   * (slow server or slow network) from one that never left the phone. The
   * error text cannot: both read "Failed to fetch".
   */
  hexes_refresh_network_error: {
    error: string;
    elapsed_ms?: number;
    online?: boolean;
    capped?: boolean;
  };
  batch_claim_error: { status: number; count: number };
  /**
   * Queued blocks thrown away for good: the server said too late (410), this
   * phone cannot prove it played the run (403, or no token stored), or the
   * run ended and late blocks are not taken (409).
   *
   * B091: `source` says who dropped it. On the run page runAgeMin is minutes
   * since the run started; from the sweep it is minutes since the oldest
   * queued block (null for old queues without stamps), which splits stale
   * queues cleared days later from fresh loss. `serverClosed` is true when
   * the run page had seen the server close the run (409, such as an
   * auto-close) before the queue went; `lateReason` is the 410's reason.
   */
  /**
   * B104: the finish answer's firstCapture on a first run. `sent` is how
   * many startCells the phone sent, `accuracyM` the start fix's accuracy
   * on a grant (T&S reviews the 50-100 m ones). No block id. Only first
   * runs: the server sends no firstCapture for a player's later runs.
   */
  first_capture: { granted: boolean; reason: string; sent: number; accuracyM?: number };
  run_queue_dropped: {
    reason: "late_window_closed" | "forbidden" | "ended" | "no_token";
    count: number;
    runAgeMin: number | null;
    runId?: string;
    source?: "run" | "sweep";
    serverClosed?: boolean;
    lateReason?: string | null;
  };
  /** A claim got 409 mid-run: the run page stops and leaves the queue to the sweep. */
  run_queue_handed_over: { count: number; runAgeMin: number | null };
  /** The sweep sent blocks of a run no longer on screen and the server took them. */
  run_queue_late_accepted: { count: number };
  /** The server refused this run's uploads for good; the player was told. */
  run_claim_refused: { has_token: boolean };
  /** A tab older than the live build reloaded itself after a refusal. */
  stale_client_reload: { from: string; to: string };
  /**
   * The server would not hand this phone the wallet's owner key. `trigger`
   * is "load" for a wallet with nothing yet (asked on load) and "action"
   * for a rename or link code; before 22 Dec 2026 every load asked.
   */
  owner_key_refused: { run_tokens: number; trigger: "load" | "action" };
  /** "Prove this phone" (B063c). Trust and Safety watches these. */
  owner_key_rekey_started: { chain: string };
  owner_key_rekeyed: { had_key: boolean; chain: string };
  owner_key_rekey_failed: { reason: string; status?: number };
  batch_claim_network_error: {
    count: number;
    error: string;
    elapsed_ms?: number;
    online?: boolean;
    /** Present only when the server answered and the answer could not be used. */
    status?: number;
    capped?: boolean;
  };
  run_start_error: { status: number };
  run_start_network_error: { error: string; capped?: boolean };
  run_finish_error: { status: number };
  run_finish_network_error: { error: string; capped?: boolean };
  blocks_captured: { count: number };

  // Rewards.
  reward_claim_started: { amount_usdm: string; badge_count: number };
  reward_claim_confirmed: { amount_usdm: string; tx_hash: string };
  reward_claim_failed: { reason: string };
  // Hidden treasures (tap + relayer claim).
  drop_found: { drop_id: string; token: string; amount: string };
  drop_heat: { level: number };
  // Weekly challenges (paid entry by token transfer).
  challenge_viewed: { challenge: string; entered: boolean };
  /** An entrant without the badges was told they are not in the draw yet. */
  challenge_reminder_shown: {
    challenge: string;
    state: "claim" | "missing";
    missing: number;
  };
  /** What they did with it: went to claim or run, or put it off. */
  challenge_reminder_action: { challenge: string; action: "go" | "later" };
  /** Past payer not in this week's challenge: the once-per-challenge nudge. */
  challenge_comeback_shown: { challenge: string };
  challenge_comeback_action: { challenge: string; action: "enter" | "later" };
  challenge_enter_started: { challenge: string; needs_approval?: boolean };
  challenge_approve_started: { challenge: string; amount: string };
  challenge_approve_sent: { challenge: string; tx_hash: string; fee: string };
  challenge_approved: { challenge: string; tx_hash: string };
  challenge_approve_failed: {
    reason: string;
    message?: string;
    code?: string;
    details?: string;
    error_name?: string;
    fees_tried?: string;
  };
  challenge_entered: { challenge: string; tx_hash: string; already?: boolean };
  /**
   * Every try that did not end in an entry, once, with why. "no-funds",
   * "out-of-time", "entries-closed", "needs-approval" and "network" are the
   * card's own; "approve-*" is the approval that comes before the entry (its
   * detail is in challenge_approve_failed), and "wallet-not-ready" is a tap
   * before the wallet or the challenge had loaded.
   */
  challenge_enter_failed: {
    reason: string;
    challenge?: string;
    tx_hash?: string;
    balance?: string;
    status?: number;
  };
  drop_claim_started: { count: number; surface: "run" | "me" | "challenge" };
  /** `by`: who paid the network fee. */
  drop_claim_sent: { count: number; tx_hash: string; by?: "player" | "relayer" };
  drop_claim_failed: { reason: string; by?: "player" | "relayer" };
  drop_claim_rejected: { count: number };
  /** Tapped the MiniPay add-cash link after "not enough funds". */
  challenge_add_cash_tapped: { challenge: string };
  /**
   * B095: the card showed "you have X, you need Y more" instead of Enter.
   * `reason`: "balance" (the API read it short) or "no-funds" (the tap
   * failed). `balance` in token units (6 decimals for USDT), "" if unknown.
   */
  challenge_enter_blocked: { challenge: string; reason: "balance" | "no-funds"; balance: string };
  /** B095: tapped "Deposit USDT in MiniPay" from that state. */
  add_cash_tapped: { challenge: string; balance: string };
  /**
   * Back in the app after an add-cash tap (once per tap); the challenge
   * sheet opens on it. `reload`: MiniPay reloaded the app on the way back.
   * None of these after a tap means the tab's memory of it was lost.
   */
  add_cash_returned: { challenge: string; reload: boolean };
  /** B095: entered the challenge after an add-cash tap in this tab. */
  entered_after_add_cash: { challenge: string };
  /** B060 free weekly track line seen on the challenge card. */
  free_track_progress_viewed: {
    challenge: string;
    week_done: boolean | null;
    weeks: number | null;
  };
  /** First time this device saw this week finished for the free track. */
  free_track_completed: { challenge: string };
  /** First time this device saw the reviewed count reach a tier (95-99). */
  free_track_tier_unlocked: { id: number };
  /** Opened the chest holding last week's challenge result. */
  challenge_result_revealed: { challenge: string; won: boolean };
  /** Shared a challenge win from the card. */
  challenge_win_shared: { challenge: string };
  /** Opened the weekly challenge sheet from its compact card. */
  challenge_opened: { challenge: string; pending_result: boolean };
  // Support form (in-app form posted to /api/support).
  support_form_opened: { source?: "direct_link" };
  support_sent: {
    topic: string;
    chars: number;
    screenshot: boolean;
    has_wallet: boolean;
    /** The id in the ticket's subject, so the mail leads to the player's events. */
    ticket: string;
  };
  /**
   * The support form could not send. `status` 0: no answer at all, and then
   * `error_name` / `error_message` say what threw (B032). `status` -1 with
   * `reason` "incomplete": the player tapped Send with fields still to fix,
   * listed in `missing` (comma separated, form order).
   */
  support_failed: {
    status: number;
    reason?: "incomplete";
    missing?: string;
    screenshot: boolean;
    screenshot_kb?: number;
    online?: boolean;
    error_name?: string;
    error_message?: string;
  };
  // "Mint your blocks as NFTs" (Hexes v2).
  nft_mint_started: { count: number };
  nft_mint_confirmed: { count: number; tx_hash: string };
  /** The relayer minted for a player who could not pay (up to 100 a day). */
  nft_mint_sponsored: { count: number; tx_hash: string };
  nft_mint_failed: { reason: string; message?: string; count?: number };

  // Friction / errors that gate the golden path.
  /**
   * `prior_permission` is what the browser had already decided before we
   * asked. "denied" means it refused without showing a prompt, which the
   * player never saw happen; "prompt" means the player said no themselves.
   */
  gps_denied: { prior_permission: string };
  /** First-run location explainer shown before the browser prompt. */
  gps_prompt_shown: { permission: string };
  /**
   * What the browser already decided about location, read without prompting.
   * Tells us how many players are stuck on a denial they cannot see, and how
   * often MiniPay drops a permission it had already been given.
   */
  gps_permission_known: { permission: string };
  gps_prompt_accepted: Record<string, never>;
  /** "Try again" on the blocked-location banner. */
  gps_retry: { from: string };
  // The device GPU cannot draw the map. Sentry drops these; this counts them.
  map_webgl_failed: { path: string };
  // What the GPU supports, recorded once per page load before the first map.
  // MapLibre 6 requires WebGL2 and refuses to build a map without it, so
  // `webgl2` is the share of players who would keep their map on an upgrade.
  // `renderer` is null wherever the browser treats it as fingerprinting.
  map_gpu_support: {
    webgl: number;
    webgl2: boolean;
    renderer: string | null;
    max_texture_size: number | null;
    path: string;
  };
  // Which renderer a phone was given, and why. One per page load. `source`
  // says whether the answer was probed now or remembered, which is the first
  // thing to ask of a player report: a wrong remembered tier looks exactly
  // like a wrong probe until you can tell them apart.
  map_tier_resolved: {
    tier: "gl2" | "gl1" | "grid";
    source: "probe" | "cache" | "override";
    reason: string;
    webgl: number;
    renderer: string | null;
    max_texture_size: number | null;
  };
  // The map drew. `ms` is from the build call to the first frame, so a tier
  // that technically works but takes eight seconds is visible as such.
  map_render_ready: {
    tier: "gl2" | "gl1" | "grid";
    engine: "maplibre" | "grid";
    path: string;
    ms: number;
  };
  // The map did not draw. `stage` separates a library that would not load
  // from a constructor that threw from a style that never arrived, because
  // those have different causes and only one of them is the GPU.
  map_render_failed: {
    tier: "gl2" | "gl1" | "grid";
    engine: "maplibre" | "grid";
    path: string;
    stage: "import" | "construct" | "style" | "draw";
    // What gave up, which the stage cannot say: the worker and the tile host
    // both fail at `style`. Lets "the tile host is down" be counted apart
    // from "the bundle is wrong" without parsing messages in a query.
    cause: "worker" | "tiles" | "webgl" | "other";
    message: string;
  };
  // A map that started and never drew, and never threw either. Before this
  // the telemetry only had "ready" and "failed", so a map stuck halfway
  // produced no event at all and a player reporting "the map did not load"
  // could not be matched to anything. `ms` says how long it had been blank
  // and `stage` the step it was stuck in.
  // A tile, sprite or glyph that failed after the map was already on screen.
  // Separated from map_render_failed because mixing them inflated that metric
  // by a factor of forty: see the note on `drawn` in lib/map/mapTelemetry.
  map_tiles_degraded: {
    tier: string;
    path: string;
    cause: string;
    message: string;
  };
  map_render_stalled: {
    tier: "gl2" | "gl1" | "grid";
    engine: "maplibre" | "grid";
    path: string;
    stage: "import" | "construct" | "style" | "draw";
    ms: number;
  };
  // Where this load's basemap came from. `fallback` means the style could
  // not be had inside the budget and the map was built with no streets on
  // it, which used to be a map that never appeared at all. The rate of this
  // is the health of the tile host, measured on our side for the first time:
  // every previous failure happened on the player's phone against a third
  // party and was invisible to us.
  map_style_loaded: {
    outcome: "origin" | "fallback";
    ms: number;
    reason?: string;
  };
  // The GPU took the context back, usually under memory pressure. Distinct
  // from a failure: the map worked and then stopped.
  map_context_lost: { tier: "gl2" | "gl1" | "grid"; path: string };
  // The map's worker file did not load and the map was rebuilt once to
  // ask for it again. A map_render_ready after this is the retry working.
  map_worker_retry: { path: string };
  // The GPU gave the context back and the map redrew.
  map_context_restored: { tier: "gl2" | "gl1" | "grid"; path: string };
  // A tier was proven wrong by a failure and thrown away, so the next load
  // probes again instead of repeating it for a week.
  map_tier_forgotten: { tier: "gl2" | "gl1" | "grid"; reason: string };
  // The player closed the "this phone cannot draw the map" notice. How often
  // this happens on a tier is the closest thing to asking them whether the
  // fallback is acceptable.
  map_notice_dismissed: { tier: "gl2" | "gl1" | "grid"; path: string };
  // The player chose which way is up on the run map.
  map_orientation_set: { mode: "north" | "heading" };
  // The run map drew dots instead of blocks (zoomed out). `rows` is what
  // was in view, `dots` what was drawn, `ms` the time to group and draw.
  map_dots_shown: {
    zoom: number;
    rows: number;
    dots: number;
    ms: number;
    in_run: boolean;
  };
  // A paint of the run map that took long enough to feel.
  map_paint_slow: {
    ms: number;
    rows: number;
    zoom: number;
    is_dots: boolean;
    in_run: boolean;
  };
  // The camera stopped following the player (they dragged the map) or went
  // back to them (centre button, or turning the map to their direction).
  map_follow_set: {
    is_following: boolean;
    reason: "drag" | "center" | "orientation";
    in_run: boolean;
  };
  // In-app directions (app/run/Destination). Started says how the player
  // moves and how long the trip is; ended says how it finished, which is the
  // number that tells whether people actually follow it to the end.
  nav_route_started: {
    mode: "walk" | "bicycle" | "drive";
    distance_m: number;
    in_run: boolean;
  };
  nav_route_ended: {
    reason: "arrived" | "cancelled";
    reroutes: number;
  };
  // MiniPay iOS rejects a postMessage in its own bridge (not app code).
  wallet_bridge_rejected: Record<string, never>;
  gps_unavailable: Record<string, never>;
  /**
   * The GPS chip did not answer in time and we asked the network provider
   * instead, rather than telling the player they cannot play. `code` is the
   * Geolocation error that triggered it. Count it against gps_retry, the
   * banner's Try again button: 201 people tapped that in 7 days.
   */
  gps_coarse_retry: { code: number };
  gps_minipay_ios_blocked: Record<string, never>;
  // Fired on a 1-in-20 sample when a GPS fix is dropped because accuracy
  // exceeds the capture threshold. Sampled to avoid drowning the event
  // stream in a bad-signal urban canyon or an indoor session.
  gps_low_accuracy_dropped: { accuracy: number };
  // Fired when the client refuses to interpolate hexes between the previous
  // GPS fix and the current one because the gap is too long (>10s since last
  // fix) or the tab returned from a hidden state. Trigger tells which guard
  // fired; gap_seconds and segment_distance_m size the "how much did the
  // runner miss?" question. Data feeds the decision on whether to add a
  // routing service (Mapbox/OSRM/Google Directions) for gap recovery.
  gps_gap_detected: {
    trigger: "time" | "visibility";
    gap_seconds: number;
    segment_distance_m: number;
    /** Visibility only: the app was away briefly and kept the path. */
    anchor_kept?: boolean;
  };
  wallet_missing: { env: string };
  sponsor_mint_failed: { reason: string };

  // How each screen behaves (lib/client/uiTelemetry). Controls are named by
  // i18n key, link target or tag; the text on screen is never sent.
  /**
   * One stay on a screen, sent when the player leaves it or hides the app.
   * Counts that are zero are left out, so a missing `dead_taps` is none.
   */
  screen_left: {
    screen: string;
    visible_sec: number;
    taps: number;
    /** Taps per control, the ten most used. */
    tap_map?: Record<string, number>;
    first_tap_ms?: number;
    /** The control did nothing that could be seen within a second. */
    dead_taps?: number;
    /** Bursts of three quick taps on the same control. */
    rage_taps?: number;
    /** Taps on a disabled button. */
    disabled_taps?: number;
    /** How far down the page they got; absent when they never scrolled. */
    scroll_pct?: number;
    /** CLS of this stay (worst session window), and what moved the most. */
    layout_shift?: number;
    shift_el?: string;
    /** Our API answering 5xx, and the slowest call over a second. */
    api_errors?: number;
    slowest_api?: string;
    slowest_api_ms?: number;
    /** Own API calls started in the first 5 s, and most at once (B108). */
    api_open_calls?: number;
    api_open_peak?: number;
  };
  ui_rage_tap: { screen: string; control: string; capped?: boolean };
  ui_dead_tap: {
    screen: string;
    control: string;
    /** "not_control" is text or a card that looks tappable and is not. */
    kind: "disabled" | "no_response" | "not_control";
    capped?: boolean;
  };
  /**
   * One of our API calls took over 3 s with the app on screen. The split
   * (lib/client/uiTelemetry slowCallSplit) says where the time went;
   * server_ms comes from the Server-Timing header, only on routes that send it.
   */
  ui_api_slow: {
    screen: string;
    route: string;
    ms: number;
    status: number;
    wait_ms?: number;
    ttfb_ms?: number;
    server_ms?: number;
    download_ms?: number;
    capped?: boolean;
  };
  /**
   * One of our API calls got a 5xx that our server did not make: the proxy
   * in front of the phone gave up (lib/net/responseOrigin). These are not
   * mailed from Sentry, so this event is where a rise shows (B115).
   */
  api_proxy_cut: { route: string; status: number; capped?: boolean };
  /** A link to the run map, from whichever screen it was on. */
  run_cta_tapped: { screen: string; control: string };
  /**
   * The first page of this load was one people share (a run, a profile), or
   * carried a sharer's `?ref=`. The name in the ref is not sent.
   */
  referral_landing_viewed: {
    surface: "run" | "profile" | "other";
    has_ref: boolean;
    src: RefSrc | "none";
  };

  // Misc.
  locale_toggled: { from: "en" | "es"; to: "en" | "es" };
  /** Tu > Ajustes > Apariencia. */
  theme_changed: {
    from: "auto" | "light" | "dark";
    to: "auto" | "light" | "dark";
  };
  share_button_pressed: {
    /** run_summary_first: the first run's own Share, before the claim (B093). */
    surface: "run_summary" | "run_summary_first" | "profile";
    channel?: "x" | "facebook" | "instagram" | "whatsapp" | "telegram" | "copy" | "sheet";
    /** What the run summary's caption is about. */
    kind?: "blocks" | "badges";
  };
  /** The run's share sheet opened; share_button_pressed is the app picked in it. */
  share_sheet_opened: { surface: "run_summary" | "run_summary_first"; menu: boolean };
  /** The "still no GPS" banner came up during a run. */
  run_gps_stuck_shown: { after_sec: number };
  /** Before Start: the block under the player will not count if they stay. */
  start_spot_hint_shown: { kind: "used" | "owned" };
  // Which path actually worked: web intent, system sheet, clipboard, none.
  share_result: {
    surface: "run_summary" | "run_summary_first" | "profile";
    channel: "x" | "facebook" | "instagram" | "whatsapp" | "telegram" | "copy" | "sheet";
    method: "intent" | "sheet" | "copied" | "none";
  };
};

type EventName = keyof EventMap;

let initialized = false;

/**
 * One-time init on the client. Called from PostHogProvider on mount. Safe to
 * call more than once (guarded). Server renders are no-ops because posthog-js
 * gates itself on `typeof window`.
 */
export function initAnalytics(): PostHog | null {
  if (initialized) return posthog;
  if (typeof window === "undefined") return null;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) {
    log.warn("NEXT_PUBLIC_POSTHOG_KEY not set; analytics disabled");
    return null;
  }
  posthog.init(key, {
    // Route through our /ingest proxy (see next.config.ts rewrites) so the
    // requests look same-origin. MiniPay's WebView and mobile ad blockers
    // otherwise silently drop calls to us.i.posthog.com.
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    // Autocapture was ~21k events a day (Oct 2026) and pushing the billing
    // limit; every decision we take reads our own named events instead.
    autocapture: false,
    // The only source of $pageview. It patches pushState and replaceState, so
    // App Router navigations are in it; a manual capture next to it counted
    // every page twice until Dec 2026.
    capture_pageview: "history_change",
    capture_pageleave: true,
    capture_performance: true,
    // Global window.onerror + unhandledrejection hooks. Errors show up as
    // $exception events in PostHog with stack traces (grouped by fingerprint).
    // Cheaper than wiring a full Sentry SDK, sufficient for a hobby MVP.
    capture_exceptions: true,
    // PostHog's surveys bundle is 37 KB on the wire and nothing here uses
    // surveys. On the connections this game runs on that is a request and a
    // download for a feature that does not exist.
    disable_surveys: true,
    before_send: (event) => {
      if (!event || event.event !== "$exception") return event;
      const props = event.properties ?? {};
      const parts: string[] = [];
      const values = props.$exception_values;
      if (Array.isArray(values)) {
        for (const value of values) {
          if (typeof value === "string") parts.push(value);
        }
      } else if (typeof values === "string") {
        parts.push(values);
      }
      const list = props.$exception_list;
      if (Array.isArray(list)) {
        for (const item of list) {
          if (
            item &&
            typeof item === "object" &&
            "value" in item &&
            typeof item.value === "string"
          ) {
            parts.push(item.value);
          }
        }
      }
      if (parts.some((part) => isBrowserNoise(part))) return null;
      // Already counted as wallet_bridge_rejected by the Sentry hook; as an
      // exception it only reads as a bug that is not one (P173).
      if (parts.some((part) => isWalletBridgeRejection(part))) return null;
      return event;
    },
    // Session replay for MiniPay debugging. Masks by default: no text inside
    // form inputs, no textarea content, no <img> pixels. Wallet addresses in
    // rendered spans stay visible on purpose (they are already public).
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "[data-ph-mask]",
      // The network tab of a replay lists every request, and ours carry the
      // player's position in the query.
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        ...(request.name ? { name: scrubUrl(request.name) } : {}),
      }),
    },
    // Replay pulls a ~150 KB recorder script and records every DOM change.
    // On 2 GB Android phones and data-saver proxies (Opera Mini on itel, 15
    // Oct) the script arrived broken and threw (MINIKLAIM-Y). Skip it there.
    // And only a sample of the rest, so the monthly quota lasts the month
    // (lib/replaySample).
    disable_session_recording: isConstrainedDevice() || !replaySampled(),
    persistence: "localStorage+cookie",
    loaded: (ph) => {
      if (process.env.NODE_ENV !== "production") ph.debug(false);
      // Direct land on /run: this callback runs after init, which is later
      // than the pageview effect, so the pause has to happen here too.
      if (window.location.pathname === "/run") ph.stopSessionRecording();
    },
  });
  initialized = true;
  syncClientContext();
  log.info("posthog initialized", { host: "/ingest" });
  return posthog;
}

/** Low memory, few cores, or the user asked the browser to save data. */
export function isConstrainedDevice(
  nav: {
    deviceMemory?: number;
    hardwareConcurrency?: number;
    connection?: { saveData?: boolean };
  } | null = typeof navigator === "undefined" ? null : (navigator as never),
): boolean {
  if (!nav) return false;
  if (nav.connection?.saveData === true) return true;
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 2)
    return true;
  if (
    typeof nav.hardwareConcurrency === "number" &&
    nav.hardwareConcurrency <= 2
  )
    return true;
  return false;
}

// Super properties ride on $exception too. Refresh on navigation: the host
// provider can appear after the first init.
export function syncClientContext(): void {
  if (!initialized || typeof window === "undefined") return;
  posthog.register({
    wallet_host: clientWalletHost(),
    pathname: window.location.pathname,
    ...(themeResolved ? { theme_resolved: themeResolved } : {}),
  });
}

// The theme the player sees (light or dark), as a super property so every
// event says who plays dark. Kept here until analytics initializes.
let themeResolved: "light" | "dark" | null = null;

export function setThemeSuperProperty(theme: "light" | "dark"): void {
  themeResolved = theme;
  if (initialized) posthog.register({ theme_resolved: theme });
}

/**
 * Fire a typed event. Silently no-ops if analytics never initialized (e.g. env
 * key missing) so feature code can call track() unconditionally.
 */
export function track<E extends EventName>(
  event: E,
  properties?: EventMap[E],
): void {
  if (!initialized) return;
  posthog.capture(event, properties);
}

/** Events sent per key by trackLimited in this page session; the rest are dropped. */
export const LIMITED_EVENTS_PER_SESSION = 5;
const limitedCounts = new Map<string, number>();

/**
 * Take one of the `limit` slots for `key`. `send` is false once they are used
 * up; `capped` marks the last one so the receiver knows more were dropped.
 */
export function takeLimitedSlot(
  key: string,
  limit = LIMITED_EVENTS_PER_SESSION,
): { send: boolean; capped: boolean } {
  const n = (limitedCounts.get(key) ?? 0) + 1;
  if (n > limit) return { send: false, capped: false };
  limitedCounts.set(key, n);
  return { send: true, capped: n === limit };
}

/**
 * Like track(), but at most LIMITED_EVENTS_PER_SESSION times per event name
 * in a page session, and the last one carries `capped: true`. For retry-loop
 * errors (a player without signal during a long run fires hundreds of
 * identical "Failed to fetch" events) a handful says as much as all of them,
 * and the per-day totals stop depending on one phone's coverage.
 */
export function trackLimited<E extends EventName>(
  event: E,
  properties: EventMap[E],
  limit = LIMITED_EVENTS_PER_SESSION,
): boolean {
  const slot = takeLimitedSlot(event, limit);
  if (!slot.send) return false;
  track(event, slot.capped ? { ...properties, capped: true } : properties);
  return true;
}

/** Test hook: forget the per-session counts. */
export function resetLimitedEvents(): void {
  limitedCounts.clear();
}

/**
 * Bind the current PostHog session to a wallet address. Called on every
 * successful wallet connection. Wallet address is our stable user identifier;
 * anonymous events fired before this get merged onto the user timeline via
 * PostHog's alias handling.
 */
export function identify(
  address: `0x${string}`,
  props?: { env?: string; chain_id?: number; has_username?: boolean },
): void {
  if (!initialized) return;
  const id = address.toLowerCase();
  // Same wallet as the stored identity: only refresh the person properties.
  // A repeat identify() is a no-op for PostHog anyway, but this keeps it from
  // sending an $identify event on every page load.
  if (posthog.get_distinct_id() === id) {
    if (props) posthog.setPersonProperties(props);
    return;
  }
  posthog.identify(id, props);
}

/**
 * The wallet this browser was last identified as, or null. For the support
 * form when no wallet is connected on that page: on 2 Dec 2026 a player sent
 * three tickets from /about and all three said "Wallet: not connected",
 * though this browser had been identified as their wallet all along.
 */
export function knownWalletAddress(): `0x${string}` | null {
  if (!initialized) return null;
  return walletFromDistinctId(posthog.get_distinct_id());
}

/** A PostHog distinct id that is a wallet (identify() lowercases it), or null. */
export function walletFromDistinctId(id: unknown): `0x${string}` | null {
  return typeof id === "string" && /^0x[0-9a-f]{40}$/.test(id) ? (id as `0x${string}`) : null;
}

/** Clear identity on disconnect so subsequent events are anonymous again. */
export function resetIdentity(): void {
  if (!initialized) return;
  posthog.reset();
}

export type IdentityAction = "identify" | "reset" | "none";

/**
 * What to do with the PostHog identity for the current wallet state.
 *
 * wagmi starts every page load as "connecting"/"reconnecting" (or briefly
 * "disconnected" before the MiniPay provider injects) and only then reports
 * the account. Resetting on that first not-connected render threw away the
 * stored identity and minted a new anonymous person on every page load, which
 * is why PostHog counted ~14k people against ~8k real players. So: identify
 * whenever an address is connected; reset only when a wallet that was
 * identified in this page session actually disconnects.
 */
export function identityAction(
  status: "connected" | "connecting" | "reconnecting" | "disconnected",
  address: string | undefined,
  identifiedThisSession: string | null,
): IdentityAction {
  if (status === "connected" && address) return "identify";
  if (status === "disconnected" && identifiedThisSession) return "reset";
  return "none";
}

let lastUsername: string | null = null;

/** Attach the player's username to their PostHog person, once per change. */
export function setPersonUsername(username: string | null | undefined): void {
  if (!initialized || !username || username === lastUsername) return;
  lastUsername = username;
  posthog.setPersonProperties({ username });
}

/**
 * track() for an event sent as the page goes away: a beacon survives the
 * unload, a normal request is cancelled with it.
 */
export function trackOnLeave<E extends EventName>(event: E, properties: EventMap[E]): void {
  if (!initialized) return;
  posthog.capture(event, properties, { transport: "sendBeacon", send_instantly: true });
}

/** The id PostHog knows this phone by: the wallet once identified. */
export function analyticsId(): string | null {
  return initialized ? posthog.get_distinct_id() || null : null;
}

/** The PostHog session, so a Sentry error can be matched to its replay. */
export function analyticsSession(): { id: string; replayUrl: string | null } | null {
  if (!initialized) return null;
  const id = posthog.get_session_id();
  if (!id) return null;
  return {
    id,
    replayUrl: posthog.sessionRecordingStarted()
      ? posthog.get_session_replay_url({ withTimestamp: true, timestampLookBack: 30 })
      : null,
  };
}

/**
 * Replay stays on for the rest of the app. The run screen pauses it: the
 * page is a live map, and a recording of that walk is uplink on cellular
 * for no debugging value (the canvas itself is not captured).
 */
export function syncSessionRecording(pathname: string): void {
  if (!initialized) return;
  if (pathname === "/run") posthog.stopSessionRecording();
  // Leaving /run must not start a recording on a device that was never
  // meant to record: starting it by hand overrides the init option.
  else if (!isConstrainedDevice() && replaySampled())
    posthog.startSessionRecording();
}

/**
 * Add or update properties on the current user without a new event. Used for
 * post-connect enrichment (username picked, wallet linked, etc.).
 */
export function setUserProps(props: Record<string, unknown>): void {
  if (!initialized) return;
  posthog.setPersonProperties(props);
}
