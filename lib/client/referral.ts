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
      if (body.saved === true) track("referral_saved", { src: visit.src });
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
