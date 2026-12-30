import { type Github, type GithubCommit, GithubError, type GithubRepo, type GithubUser, liveGithub } from "@/lib/adapters/github";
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

/** Newest projects whose commits are read, one request each. */
const READ_COMMITS_OF = 3;
/** Names that GitHub gives to commits without a real owner. */
const NOBODY = /^(?:invalid-email-address|ghost|web-flow)$|\[bot\]$/i;

/**
 * Whose commits these are, if they were made with this email. Anyone can type an email into a commit, so
 * GitHub must also credit an account with it. Null when it credits several, because then it is not clear.
 */
function accountOf(commits: GithubCommit[], email: string): string | null {
  const same = commits.filter((c) => c.email?.trim().toLowerCase() === email.trim().toLowerCase());
  const logins = new Set(same.flatMap(({ login }) => (login && !NOBODY.test(login) ? [login.toLowerCase()] : [])));
  return logins.size === 1 ? [...logins][0] : null;
}

/** True if the account's own public commits carry this email. It is compared here and not sent to GitHub. Throws when GitHub does not answer. */
export async function hasEmail(username: string, repos: GithubRepo[], email: string, github: Github | null = isLive.ai() ? liveGithub : null): Promise<boolean> {
  for (const repo of github ? repos.filter((r) => !r.fork).slice(0, READ_COMMITS_OF) : [])
    try {
      if (accountOf(await github!.commits(repo, username), email) === username.toLowerCase()) return true;
    } catch (error) {
      // An empty project has no commits.
      if (!(error instanceof GithubError && error.kind === "missing")) throw error;
    }
  return false;
}

/** The username of the account that made public commits with this email, if there is one. Sends the email to GitHub. Throws when it does not answer. */
export async function findByEmail(email: string, github: Github | null = isLive.ai() ? liveGithub : null): Promise<string | null> {
  if (!github || !/^[^\s@:"]+@[^\s@:"]+$/.test(email)) return null;
  return accountOf(await github.commitsBy(email), email);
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
