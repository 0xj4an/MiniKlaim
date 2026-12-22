"use client";

import { useEffect } from "react";
import { captureRef } from "@/lib/client/ref";

/** Keeps the ?ref= a shared link was opened with. Renders nothing. */
export function RefCapture() {
  useEffect(() => {
    captureRef();
  }, []);
  return null;
}
