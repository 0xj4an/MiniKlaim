"use client";

import { useEffect, useState } from "react";
import { installIdHeaders } from "@/lib/client/installId";
import { heldOwnerKeyHeaders } from "@/lib/wallet/ownerKey";
import { type CrewResponse, parseCrewResponse } from "./view";

/**
 * The player's crew from GET /api/crew. Null while loading and whenever crews
 * are not open to this player: 404 is the launch gate (before the public date
 * only preview wallets get an answer), 403 means no owner key on this phone.
 * A phone holding no key does not ask at all (see heldOwnerKeyHeaders).
 * Either way the UI draws nothing, so there is no error state to show.
 *
 * One request per wallet per page load: the run summary, the challenge sheet
 * and /me can all ask, and they share the answer.
 */
const cache = new Map<string, Promise<CrewResponse | null>>();

async function load(address: string): Promise<CrewResponse | null> {
  try {
    const headers = heldOwnerKeyHeaders(address);
    if (Object.keys(headers).length === 0) return null;
    // The phone's install id rides along; the server keeps its hash only for
    // players in a crew, for the same-device hold (Privacy, crews line).
    const res = await fetch(`/api/crew?address=${address}`, {
      headers: { ...headers, ...installIdHeaders() },
    });
    if (!res.ok) return null;
    return parseCrewResponse(await res.json());
  } catch {
    return null;
  }
}

export function fetchCrew(address: string): Promise<CrewResponse | null> {
  const key = address.toLowerCase();
  let pending = cache.get(key);
  if (!pending) {
    pending = load(key);
    // Kept for the page load, gated answers too: a 404 does not change
    // between two runs, and a reload asks again.
    cache.set(key, pending);
  }
  return pending;
}

export function useCrew(address: string | null | undefined): {
  data: CrewResponse | null;
  loaded: boolean;
} {
  const [state, setState] = useState<{
    for: string | null;
    data: CrewResponse | null;
  }>({ for: null, data: null });
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    void fetchCrew(address).then((data) => {
      if (!cancelled) setState({ for: address, data });
    });
    return () => {
      cancelled = true;
    };
  }, [address]);
  const loaded = !!address && state.for === address;
  return { data: loaded ? state.data : null, loaded };
}
