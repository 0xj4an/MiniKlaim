const KEY = "mk_install_id";

/**
 * A random id this app makes once per phone and keeps in localStorage. The
 * server stores only its hash, to hold crews where several wallets on one
 * phone invite each other (lib/crew/rules.ts, same-device). Null when
 * storage is not available.
 */
export function installId(): string | null {
  try {
    const have = localStorage.getItem(KEY);
    if (have && /^[A-Za-z0-9_-]{16,64}$/.test(have)) return have;
    const next = crypto.randomUUID();
    localStorage.setItem(KEY, next);
    return next;
  } catch {
    return null;
  }
}

/** Headers for a crew call: GET /api/crew records the recruiter's phone. */
export function installIdHeaders(): Record<string, string> {
  const id = installId();
  return id ? { "x-install-id": id } : {};
}
