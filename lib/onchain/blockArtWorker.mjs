// Renders block NFT cards off the main thread (B106e). Loaded by
// lib/onchain/artRenderPool.ts as a plain file, not bundled, so it imports
// the same @vercel/og build that next/og uses on the Node runtime and the
// PNG bytes stay the same. It gets the card as a plain element tree and the
// fonts at start, and it never touches the database or the network.
import { parentPort, workerData } from "node:worker_threads";

const { ImageResponse } = await import("next/dist/compiled/@vercel/og/index.node.js");
const fonts = workerData.fonts;

parentPort.on("message", async ({ id, tree, width, height }) => {
  try {
    const started = performance.now();
    const res = new ImageResponse(tree, { width, height, fonts });
    const png = new Uint8Array(await res.arrayBuffer());
    parentPort.postMessage({ id, png, ms: performance.now() - started }, [png.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
});

parentPort.postMessage({ ready: true });
