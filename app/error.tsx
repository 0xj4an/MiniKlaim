"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect } from "react";
import { track } from "@/lib/analytics";
import { reloadForStaleChunk } from "@/lib/client/chunkReload";
import { reloadForDetachedHead } from "@/lib/client/headWatch";
import { isWebglFailure } from "@/lib/map/isWebglFailure";
import { useLocale } from "@/lib/i18n";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useLocale();
  useEffect(() => {
    if (reloadForDetachedHead(error)) {
      track("head_detach_reload", { path: window.location.pathname });
      return;
    }
    if (reloadForStaleChunk(error)) {
      track("stale_chunk_reload", { path: window.location.pathname });
      return;
    }
    track("app_crash", {
      error: error.message,
      digest: error.digest ?? "none",
      stack: error.stack?.slice(0, 200) ?? "none",
    });
    // React caught this crash, so Sentry's global handlers never saw it and it
    // only reached PostHog. The `boundary` tag tells beforeSend to keep it even
    // when it is a WebGL failure (dropped elsewhere because the map shows a
    // notice): here the notice never appeared and the page crashed.
    const webgl = isWebglFailure(error.message);
    Sentry.captureException(error, {
      tags: {
        boundary: "app",
        ...(webgl ? { source: "map" } : {}),
        ...(error.digest ? { digest: error.digest } : {}),
      },
      ...(webgl
        ? { fingerprint: ["webgl-crash", window.location.pathname] }
        : {}),
    });
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-mk-bg p-4">
      <div className="mk-flat flex w-full max-w-md flex-col gap-4 p-6 text-center">
        <h2 className="mk-title text-2xl text-mk-text">{t("error.title")}</h2>
        <p className="text-sm text-mk-sub">{t("error.body")}</p>
        {error.digest && (
          <p className="font-mono text-xs text-mk-sub">
            {t("error.id").replace("{id}", error.digest)}
          </p>
        )}
        <button onClick={reset} className="mk-btn w-full px-6">
          {t("error.tryAgain")}
        </button>
        <Link
          href="/"
          className="text-sm font-semibold text-mk-orange-text underline"
        >
          {t("common.home")}
        </Link>
      </div>
    </div>
  );
}
