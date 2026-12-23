import type { TranslationKey } from "@/lib/i18nDict";

/**
 * Why the last link redeem failed, so the screen says the right thing. Before
 * this every failure read "That code did not work", including a wallet that
 * refused the verification tx with a valid code (0xj4an, 3 Dec 2026:
 * MetaMask's Celo RPC returned an HTTP error, the code was fine).
 */
export type LinkRedeemError =
  | "code"
  | "expired"
  | "cancelled"
  | "wallet"
  | "same"
  | "busy"
  | "server";

/**
 * The error for a definite (non-2xx, non-202, non-429) answer from
 * /api/link/redeem. 410 is a code that expired before the verification tx
 * was mined (#709): the player needs a new code, not a retype, so it gets
 * its own line instead of the generic "code did not work".
 */
export function redeemErrorFor(status: number): LinkRedeemError {
  if (status === 409) return "same";
  if (status === 410) return "expired";
  // Our server failed, not the player's wallet: the tx stays valid.
  if (status >= 500) return "server";
  return "code";
}

/** The i18n key for an error, shared by both link screens. */
export function linkErrorKey(error: LinkRedeemError): TranslationKey {
  switch (error) {
    case "busy":
      return "me.link.errorBusy";
    case "same":
      return "me.link.errorSame";
    case "expired":
      return "me.link.errorExpired";
    case "cancelled":
      return "me.link.errorCancelled";
    case "wallet":
      return "me.link.errorWallet";
    case "server":
      return "me.link.errorServer";
    default:
      return "me.link.error";
  }
}
