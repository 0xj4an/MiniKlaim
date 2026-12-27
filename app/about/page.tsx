import { AboutClient } from "@/app/about/AboutClient";
import { isHexesV4 } from "@/lib/onchain/hexesV4";
import { dailyBadgeCap, dailyHexCap, dailyTokenCap } from "@/lib/onchain/sponsorRules";
import { PLANE_GROUND_RADIUS_KM } from "@/lib/runs/airportNear";

// The limits come from the server's environment, which the image build does
// not have: a page rendered at build time would print the code defaults.
export const dynamic = "force-dynamic";

export default async function AboutPage() {
  return (
    <AboutClient
      hexesV4={await isHexesV4()}
      limits={{
        cap: dailyHexCap(),
        nfts: dailyTokenCap(),
        badges: dailyBadgeCap(),
        planeKm: PLANE_GROUND_RADIUS_KM,
      }}
    />
  );
}
