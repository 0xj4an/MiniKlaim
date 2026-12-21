"use client";

import { useEffect } from "react";
import { scheduleQueueSweep } from "@/lib/client/queueSweepRunner";

/** On app start, sends blocks left queued by earlier runs. Renders nothing. */
export function QueueSweep() {
  useEffect(() => {
    scheduleQueueSweep();
  }, []);
  return null;
}
