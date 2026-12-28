import type { ReactNode } from "react";

/** A card element tree that can cross to a worker thread (structured clone). */
export type PlainNode =
  | string
  | number
  | boolean
  | null
  | undefined
  | PlainNode[]
  | { type: string; props: Record<string, unknown> };

type ElementLike = { type: unknown; props?: Record<string, unknown> };

/**
 * Turns a React element tree into plain objects: function components are
 * called here, and only `type` and `props` are kept. satori reads elements
 * by `type` and `props` alone, so the worker renders the same card from it
 * (lib/onchain/blockArtWorker.mjs).
 */
export function plainTree(node: ReactNode): PlainNode {
  if (node === null || node === undefined || typeof node !== "object") {
    return node as PlainNode;
  }
  if (Array.isArray(node)) return node.map((n) => plainTree(n as ReactNode));
  const el = node as unknown as ElementLike;
  const props = el.props ?? {};
  if (typeof el.type === "function") {
    return plainTree((el.type as (p: Record<string, unknown>) => ReactNode)(props));
  }
  if (typeof el.type !== "string") {
    throw new Error("block art: unsupported element");
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    out[k] = k === "children" ? plainTree(v as ReactNode) : v;
  }
  return { type: el.type, props: out };
}
