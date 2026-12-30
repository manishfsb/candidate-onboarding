import { HttpError, requestJson } from "@/lib/adapters/http";
import { isLive } from "@/lib/config";

/** Public facts from GitHub's own API. They show who an account belongs to when its name gives no clue. */
export interface GithubAccount {
  url: string;
  name: string | null;
  company: string | null;
  location: string | null;
  bio: string | null;
  website: string | null;
  x_url: string | null;
  public_repos: number;
  recent_repos: { name: string; description: string | null; language: string | null; stars: number }[];
}

interface User {
  html_url: string; name: string | null; company: string | null; location: string | null; bio: string | null;
  blog: string | null; twitter_username: string | null; public_repos: number;
}
interface Repo {
  name: string; description: string | null; language: string | null; stargazers_count: number; fork: boolean;
}

/** Needs no key (60 requests an hour). Runs only when research is live. Returns null if it fails. */
export async function lookUpGithub(username: string): Promise<GithubAccount | "missing" | null> {
  if (!isLive.ai() || !/^[a-z\d][a-z\d-]{0,38}$/i.test(username)) return null;
  const api = `https://api.github.com/users/${username}`;
  try {
    const [user, repos] = await Promise.all([
      requestJson<User>("GitHub", api),
      requestJson<Repo[]>("GitHub", `${api}/repos?sort=updated&per_page=20`),
    ]);
    return {
      url: user.html_url,
      name: user.name,
      company: user.company,
      location: user.location,
      bio: user.bio,
      website: user.blog || null,
      x_url: user.twitter_username ? `https://x.com/${user.twitter_username}` : null,
      public_repos: user.public_repos,
      recent_repos: repos
        .filter((repo) => !repo.fork)
        .slice(0, 8)
        .map((r) => ({ name: r.name, description: r.description, language: r.language, stars: r.stargazers_count })),
    };
  } catch (error) {
    if (isMissing(error)) return "missing";
    console.error(`GitHub lookup failed: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

interface Commit {
  commit?: { author?: { email?: string | null } | null };
  /** The account that has this email. Null when no account does. */
  author?: { login?: string } | null;
}
/** Newest projects whose commits are read, one request each. GitHub allows 60 an hour. */
const READ_COMMITS_OF = 3;

/** Names that GitHub gives to commits without a real owner. */
const NOBODY = /^(?:invalid-email-address|ghost|web-flow)$|\[bot\]$/i;

/**
 * Whose commits these are, if they were made with this email. Anyone can type an email into a commit, so
 * GitHub must also credit an account with it. Null when it credits several, because then it is not clear.
 */
function accountOf(commits: Commit[], email: string): string | null {
  const same = commits.filter((c) => c.commit?.author?.email?.trim().toLowerCase() === email.trim().toLowerCase());
  const logins = new Set(same.flatMap(({ author }) => (author?.login && !NOBODY.test(author.login) ? [author.login.toLowerCase()] : [])));
  return logins.size === 1 ? [...logins][0] : null;
}

// Errors are logged by status only, because the address of a search contains the email.
const failed = (error: unknown) =>
  console.error(`GitHub email check failed: ${error instanceof HttpError ? error.status : "no answer"}`);

/** True if the account's own public commits carry this email. The email is compared here and not sent to GitHub. */
export async function hasEmail(account: GithubAccount, email: string): Promise<boolean> {
  const login = account.url.split("/").at(-1)!;
  if (!isLive.ai()) return false;
  try {
    for (const { name } of account.recent_repos.slice(0, READ_COMMITS_OF)) {
      const commits = await requestJson<Commit[]>(
        "GitHub", `https://api.github.com/repos/${login}/${encodeURIComponent(name)}/commits?author=${login}&per_page=30`,
      ).catch((error) => {
        if (error instanceof HttpError && error.status === 409) return []; // an empty project
        throw error;
      });
      if (accountOf(commits, email) === login.toLowerCase()) return true;
    }
  } catch (error) {
    failed(error);
  }
  return false;
}

/** The username of the account that made public commits with this email, if there is one. Sends the email to GitHub. */
export async function findByEmail(email: string): Promise<string | null> {
  if (!isLive.ai() || !/^[^\s@:"]+@[^\s@:"]+$/.test(email)) return null;
  try {
    const query = encodeURIComponent(`author-email:${email}`);
    const { items } = await requestJson<{ items?: Commit[] }>("GitHub", `https://api.github.com/search/commits?q=${query}&per_page=30`);
    return accountOf(items ?? [], email);
  } catch (error) {
    failed(error);
    return null;
  }
}

const isMissing = (error: unknown) => error instanceof HttpError && error.status === 404;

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
    if (!isMissing(error)) console.error(`X lookup failed: ${error instanceof Error ? error.message : error}`);
    return isMissing(error);
  }
}
