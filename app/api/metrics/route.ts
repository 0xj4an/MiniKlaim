import { relayerFunding } from "@/lib/onchain/sponsor";

export const dynamic = "force-dynamic";

/**
 * The relayer's funding in Prometheus text format, so an alert can fire
 * days before the claim floor instead of after sponsorship stopped (the
 * content probe on /api/health only saw `sponsors_claims: false`, on 4 Dec
 * 2026, once players were already paying their own claims).
 *
 * Reads the same 60 s cache the sponsor decision uses: a scrape costs no
 * chain reads. Public figures only; the addresses are in /api/health.
 */
export async function GET() {
  const funding = await relayerFunding("celo").catch(() => null);
  const lines: string[] = [
    "# HELP miniklaim_relayer_celo CELO held by the primary relayer key.",
    "# TYPE miniklaim_relayer_celo gauge",
    "# HELP miniklaim_relayer_floor_celo Balance under which claims stop being sponsored.",
    "# TYPE miniklaim_relayer_floor_celo gauge",
    "# HELP miniklaim_relayer_sponsors_claims 1 while claims are sponsored (primary or fallback key above the floor).",
    "# TYPE miniklaim_relayer_sponsors_claims gauge",
  ];
  if (funding) {
    if (funding.celo !== null) lines.push(`miniklaim_relayer_celo ${funding.celo.toFixed(4)}`);
    lines.push(`miniklaim_relayer_floor_celo ${funding.floor}`);
    lines.push(`miniklaim_relayer_sponsors_claims ${funding.fundsClaims ? 1 : 0}`);
  }
  return new Response(lines.join("\n") + "\n", {
    status: funding ? 200 : 503,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
