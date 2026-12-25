"use client";

import { useFormStatus } from "react-dom";

/** Submits the surrounding form and stays disabled until the work has finished. */
export function RunButton({ label, busy }: { label: string; busy: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-50 disabled:cursor-wait disabled:opacity-60"
    >
      <span aria-live="polite">{pending ? busy : label}</span>
    </button>
  );
}
