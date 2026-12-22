import { ImageResponse } from "next/og";
import { describe, expect, it } from "vitest";
import { crewCard, notFoundCard, size } from "./opengraph-image";

// Satori rejects layouts TypeScript accepts; render the cards for real.
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

async function render(element: React.ReactElement): Promise<Uint8Array> {
  const res = new ImageResponse(element, { ...size });
  return new Uint8Array(await res.arrayBuffer());
}

const labels = {
  join: "Join my crew on MiniKlaim",
  blocks: "blocks",
  runs: "runs",
};

describe("crew invite card", () => {
  it("renders a PNG", async () => {
    const png = await render(
      crewCard({ username: "pedro9", hexesOwned: 5311, totalRuns: 42 }, labels),
    );
    expect(Array.from(png.slice(0, 4))).toEqual(PNG_MAGIC);
  });

  it("renders a long name", async () => {
    const png = await render(
      crewCard(
        { username: "a_very_long_name_20", hexesOwned: 0, totalRuns: 0 },
        labels,
      ),
    );
    expect(Array.from(png.slice(0, 4))).toEqual(PNG_MAGIC);
  });

  it("renders not found", async () => {
    const png = await render(notFoundCard("Player not found"));
    expect(Array.from(png.slice(0, 4))).toEqual(PNG_MAGIC);
  });
});
