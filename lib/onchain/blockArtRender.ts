import {
  BLOCK_ART_SIZE,
  blockArtCard,
  blockArtFonts,
  type BlockArtInput,
} from "@/lib/onchain/blockArt";
import { artRenderPool, type WorkerFont } from "@/lib/onchain/artRenderPool";
import { plainTree } from "@/lib/onchain/blockArtTree";

/** The fonts as plain ArrayBuffers, to send once to each new worker. */
export async function blockArtWorkerFonts(): Promise<WorkerFont[]> {
  const fonts = await blockArtFonts();
  return fonts.map((f) => ({
    ...f,
    data: f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) as ArrayBuffer,
  }));
}

/**
 * The block card as PNG, rendered in the worker thread
 * (lib/onchain/artRenderPool). Throws RenderBusyError when the queue is full.
 */
export function renderBlockArt(input: BlockArtInput): Promise<Uint8Array> {
  return artRenderPool(blockArtWorkerFonts).render(plainTree(blockArtCard(input)), BLOCK_ART_SIZE);
}
