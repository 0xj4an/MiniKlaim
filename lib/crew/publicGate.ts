import { previewAddresses } from "@/lib/league/publicGate";

/**
 * When crews open to everyone. Planned for 2027-01-04; the owner opened them
 * at once on 2026-12-22 ("solo prende todo ya"), from the crew week of
 * 2026-12-21. Before it, /api/crew and /api/crews/* answer 404 to anyone not
 * in CREW_PREVIEW_ADDRESSES (comma separated, read per request; empty means
 * nobody). Referral attribution keeps working before it.
 */
export const CREW_PUBLIC_FROM = new Date("2026-12-21T00:00:00Z");

export function crewVisible(
  address: string | null,
  now: Date = new Date(),
  raw: string | undefined = process.env.CREW_PREVIEW_ADDRESSES,
): boolean {
  if (now.getTime() >= CREW_PUBLIC_FROM.getTime()) return true;
  if (!address) return false;
  return previewAddresses(raw).has(address.toLowerCase());
}
