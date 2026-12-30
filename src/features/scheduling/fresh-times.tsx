"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Each look reads the interviewer's Google Calendar, so not more often than needed. */
const EVERY_MS = 15_000;

/**
 * Loads the free times again while someone is choosing, so one that another candidate just took
 * disappears without a reload. Only on a visible page, and at once when they come back to it.
 */
export function FreshTimes({ paused }: { paused: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (paused) return;
    const look = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router, paused]);
  return null;
}
