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
