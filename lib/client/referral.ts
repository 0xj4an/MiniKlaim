import { track } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { ownerKeyHeaders } from "@/lib/wallet/ownerKey";
import { installId } from "@/lib/client/installId";
import { clearRef, pendingRef } from "@/lib/client/ref";

const log = createLogger("client:referral");

/**
 * Send the stored ref once this device has a wallet. Any definite answer
 * (saved or not, or a ref the server cannot use) clears it; a missing owner
 * key, a server error or no network keep it for the next open.
 */
export async function submitReferral(
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const visit = pendingRef();
  if (!visit) return;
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
      return;
    }
    if (res.status === 400) clearRef();
    log.warn("referral not saved", { status: res.status });
  } catch (e) {
    log.warn("referral request failed", {
      message: e instanceof Error ? e.message : String(e),
    });
  }
}
