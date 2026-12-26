"use client";

import { useFormStatus } from "react-dom";
import s from "./screening.module.css";

/** Submits the surrounding form and stays disabled until the work has finished. */
export function RunButton({ label, busy }: { label: string; busy: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={s.button}
    >
      <span aria-live="polite">{pending ? busy : label}</span>
    </button>
  );
}
