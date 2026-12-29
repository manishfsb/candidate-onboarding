"use client";

import { useActionState, useState } from "react";
import { Avatar, Icon } from "@/features/dashboard/icons";
import { signIn } from "./actions";
import styles from "./sign-in.module.css";

/** One picture to choose. `id` "admin" is the shared account. */
export interface Tile { id: string; name: string; note: string }

/** `chosen` = who is picked already, so that only the password is left. */
export function SignInForm({ next, tiles, chosen = "admin" }: { next: string; tiles: Tile[]; chosen?: string }) {
  const [state, action, pending] = useActionState(signIn, null);
  const [visible, setVisible] = useState(false);
  const [askedGoogle, setAskedGoogle] = useState(false);

  return (
    <form action={action} className={styles.form} onSubmit={() => setAskedGoogle(false)}>
      <input type="hidden" name="next" value={next} />
      {/* Password managers save the password under this name. */}
      <input type="text" autoComplete="username" defaultValue="admin" hidden />
      <fieldset className={styles.tiles} aria-label="Profile" key={state?.profile}>
        {tiles.map(({ id, name, note }) => (
          <label key={id}>
            <input type="radio" name="profile" value={id} defaultChecked={id === (state?.profile ?? chosen)} required />
            {id === "admin" ? <i><Icon name="user" size={24} /></i> : <Avatar id={id} />}
            <strong>{name}</strong><small>{note}</small>
          </label>
        ))}
      </fieldset>
      <div className={styles.password}>
        <input name="password" type={visible ? "text" : "password"} aria-label="Password" placeholder="Password"
          autoComplete="current-password" required autoFocus />
        <button type="button" aria-label="Show password" aria-pressed={visible} onClick={() => setVisible(!visible)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 12q10-14 20 0-10 14-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />
            {visible && <path d="M4 3l16 18" />}
          </svg>
        </button>
      </div>
      <label className={styles.remember}><input type="checkbox" name="remember" />Remember me</label>
      {state && !pending && !askedGoogle && <p role="alert" className={styles.error}>{state.error}</p>}
      <button type="submit" className={styles.submit} disabled={pending}>{pending ? "Logging in…" : "Log in"}</button>
      <p className={styles.or}>or</p>
      <button type="button" className={styles.google} onClick={() => setAskedGoogle(true)}>
        <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18">
          <path fill="#4285F4" d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8a10.1 10.1 0 0 1-4.4 6.6v5.5h7.1c4.2-3.8 6.6-9.5 6.6-16.1Z" />
          <path fill="#34A853" d="M24 46c5.9 0 10.9-2 14.5-5.4l-7.1-5.5a13.2 13.2 0 0 1-19.6-6.9H4.5v5.7A22 22 0 0 0 24 46Z" />
          <path fill="#FBBC05" d="M11.8 28.2a13.2 13.2 0 0 1 0-8.4v-5.7H4.5a22 22 0 0 0 0 19.8l7.3-5.7Z" />
          <path fill="#EA4335" d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3A22 22 0 0 0 4.5 14.1l7.3 5.7A13.1 13.1 0 0 1 24 10.8Z" />
        </svg>
        Continue with Google
      </button>
      {askedGoogle && <p role="status" className={styles.notice}>Google sign-in is not connected yet. Choose a profile and use the password.</p>}
    </form>
  );
}
