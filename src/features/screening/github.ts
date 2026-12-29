import { type Github, GithubError, type GithubRepo, type GithubUser, liveGithub } from "@/lib/adapters/github";
import { HttpError, requestJson } from "@/lib/adapters/http";
import { isLive } from "@/lib/config";

/** What Claude gets to see about an account. It shows who an account belongs to when its name gives no clue. */
export interface GithubAccount extends GithubUser {
  recent_repos: { name: string; description: string | null; language: string | null; stars: number }[];
}
export type Lookup =
  | { state: "found"; account: GithubAccount; repos: GithubRepo[] }
  | { state: "missing" }
  /** GitHub did not answer. `until` is when it will, if it said so. */
  | { state: "limit" | "failed"; until: string | null };

/** Runs only when research is live, or with invented accounts. Never throws. */
export async function lookUpGithub(username: string, github: Github | null = isLive.ai() ? liveGithub : null): Promise<Lookup> {
  if (!github) return { state: "failed", until: null };
  try {
    const { user, repos } = await github.account(username);
    const recent = repos.filter((repo) => !repo.fork).slice(0, 8);
    return {
      state: "found",
      account: { ...user, recent_repos: recent.map(({ name, description, language, stars }) => ({ name, description, language, stars })) },
      repos,
    };
  } catch (error) {
    const { kind, until } = problemOf(error);
    return kind === "missing" ? { state: "missing" } : { state: kind, until };
  }
}

export function problemOf(error: unknown): { kind: GithubError["kind"]; until: string | null } {
  if (error instanceof GithubError) {
    if (error.kind !== "missing") console.error(`GitHub lookup failed: ${error.message}`);
    return { kind: error.kind, until: error.until?.toISOString() ?? null };
  }
  console.error(`GitHub lookup failed: ${error instanceof Error ? error.message : error}`);
  return { kind: "failed", until: null };
}

/**
 * Asks X's public embed service, which needs no key, if an account exists. It says nothing about the owner.
 * LinkedIn has no such service: it answers the same for real and made-up profiles.
 */
export async function isMissingOnX(address: string): Promise<boolean> {
  if (!isLive.ai()) return false;
  try {
    await requestJson("X", `https://publish.x.com/oembed?omit_script=1&url=${encodeURIComponent(address)}`);
    return false;
  } catch (error) {
    const missing = error instanceof HttpError && error.status === 404;
    if (!missing) console.error(`X lookup failed: ${error instanceof Error ? error.message : error}`);
    return missing;
  }
}
