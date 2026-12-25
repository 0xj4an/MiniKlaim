import { ImageResponse } from "next/og";
import { afterAll, describe, expect, it } from "vitest";
import { BLOCK_ART_SIZE, blockArtCard, blockArtFonts } from "@/lib/onchain/blockArt";
import { artRenderPool } from "@/lib/onchain/artRenderPool";
import { blockArtWorkerFonts, renderBlockArt } from "@/lib/onchain/blockArtRender";

const blocks = [
  { city: "Lagos", country: "NGA", lat: 6.52437, lng: 3.37921 },
  { city: "San Cristobal de las Casas", country: "MEX", lat: 16.737, lng: -92.6376 },
  { city: null, country: null, lat: -1.29207, lng: 36.82195 },
];

afterAll(() => artRenderPool(blockArtWorkerFonts).close());

describe("block art in the worker thread (B106e)", () => {
  it("gives the same PNG bytes as next/og on the main thread", async () => {
    for (const b of blocks) {
      const main = new ImageResponse(blockArtCard(b), {
        ...BLOCK_ART_SIZE,
        fonts: await blockArtFonts(),
      });
      const want = Buffer.from(await main.arrayBuffer());
      const got = Buffer.from(await renderBlockArt(b));
      expect(got.equals(want)).toBe(true);
    }
  }, 60_000);

  it("renders a run of cards back to back on one worker", async () => {
    const out = await Promise.all(
      [0, 1, 2, 3].map((i) => renderBlockArt({ ...blocks[0], lat: 6.5 + i / 100 })),
    );
    for (const png of out) expect([...png.slice(1, 4)]).toEqual([80, 78, 71]);
  }, 60_000);
});
