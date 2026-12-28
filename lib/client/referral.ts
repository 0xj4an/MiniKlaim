import { track } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { ownerKeyHeaders } from "@/lib/wallet/ownerKey";
import { installId } from "@/lib/client/installId";
import { clearRef, pendingRef } from "@/lib/client/ref";

const log = createLogger("client:referral");

/**
 * Send the stored ref once this device has a wallet. Any definite answer
 * (saved or not, or a ref the server cannot use) clears it; a missing owner
 * key, a server error or no network keep it.
 *
 * Resolves true when there is nothing left to send, false when the ref is
 * still stored and a later try could save it (B113: Home used to wait for
 * the next app open).
 */
export async function submitReferral(
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const visit = pendingRef();
  if (!visit) return true;
  try {
    const res = await fetchImpl(`/api/users/${address}/referral`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await ownerKeyHeaders(address)),
      },
      body: JSON.stringify({ ...visit, installId: installId() ?? undefined }),
    });
    if (res.status === 200) {
      const body = (await res.json().catch(() => ({}))) as { saved?: unknown };
      if (body.saved === true) track("referral_saved", { src: visit.src, source: "link" });
      clearRef();
      return true;
    }
    if (res.status === 400) {
      clearRef();
      log.warn("referral not saved", { status: res.status });
      return true;
    }
    log.warn("referral not saved", { status: res.status });
    return false;
  } catch (e) {
    log.warn("referral request failed", {
      message: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
}

/** Tries per app open, and the wait before each retry (times the try). */
export const REFERRAL_TRIES = 4;
export const REFERRAL_RETRY_MS = 15_000;

export type ReferralCodeResult =
  | { kind: "saved" }
  | { kind: "not-saved" }
  | { kind: "rate-limited" }
  | { kind: "proof-needed"; replaced: boolean }
  | { kind: "error" };

/**
 * Send the @name a new player typed as who invited them. The server trims,
 * drops a leading @ and lowercases, so the raw text goes. It answers
 * saved false for every refusal (unknown, own name, too late, already
 * invited) and never says which, so names cannot be scanned (T&S). 429 is
 * too many tries: no automatic retry.
 */
export async function submitReferralCode(
  address: string,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReferralCodeResult> {
  let result: ReferralCodeResult;
  try {
    const res = await fetchImpl(`/api/users/${address}/referral-code`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await ownerKeyHeaders(address)),
      },
      body: JSON.stringify({ code, installId: installId() ?? undefined }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      saved?: unknown;
      code?: unknown;
      replaced?: unknown;
    };
    if (res.status === 200) {
      result = body.saved === true ? { kind: "saved" } : { kind: "not-saved" };
    } else if (res.status === 429) {
      result = { kind: "rate-limited" };
    } else if (res.status === 403 && body.code === "proof-needed") {
      result = { kind: "proof-needed", replaced: body.replaced === true };
    } else if (res.status === 400) {
      result = { kind: "not-saved" };
    } else {
      log.warn("referral code not saved", { status: res.status });
      result = { kind: "error" };
    }
  } catch (e) {
    log.warn("referral code request failed", {
      message: e instanceof Error ? e.message : String(e),
    });
    result = { kind: "error" };
  }
  track("referral_code_entered", { result: result.kind });
  if (result.kind === "saved") {
    // A link ref still waiting would only be refused now: the first saved wins.
    clearRef();
    track("referral_saved", { source: "code" });
  }
  return result;
}
