"use client";

import { useState } from "react";
import s from "./offer.module.css";

const LABELS = { ready: "Download PDF", busy: "Downloading…", done: "✓ Downloaded", failed: "Try again" };

/**
 * Saves the signed letter and says so, because a browser may save a file without any message.
 * The file is fetched first, so "Downloaded" appears only after all of it has arrived.
 */
export function DownloadButton({ href }: { href: string }) {
  const [state, setState] = useState<keyof typeof LABELS>("ready");
  const save = async () => {
    setState("busy");
    try {
      const response = await fetch(href);
      if (!response.ok || response.headers.get("content-type") !== "application/pdf") throw new Error("No PDF");
      const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1];
      const address = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement("a"), { href: address, download: name ? decodeURIComponent(name) : "Offer letter.pdf" });
      document.body.append(link);
      link.click();
      link.remove();
      // Safari reads the file a moment after the click.
      setTimeout(() => URL.revokeObjectURL(address), 60_000);
      setState("done");
      setTimeout(() => setState(now => (now === "done" ? "ready" : now)), 6_000);
    } catch {
      setState("failed");
    }
  };
  return <div className={s.tools}>
    <p role="status">{state === "done" ? "Saved to your browser’s downloads." : state === "failed" ? "The download did not work." : ""}</p>
    {/* Without JavaScript, or when opened in a new tab, this is a normal download. */}
    <a className={`${s.download} ${state === "done" ? s.saved : ""}`} href={href} download aria-disabled={state === "busy"}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        if (state !== "busy") void save();
      }}>{LABELS[state]}</a>
  </div>;
}
