/**
 * Public facts from GitHub's own API. It needs no key, but then allows only 60 requests an hour from one address
 * (10 a minute for searches). GITHUB_TOKEN is optional and raises that to 5,000.
 */

export interface GithubUser {
  url: string;
  name: string | null;
  company: string | null;
  location: string | null;
  bio: string | null;
  website: string | null;
  x_url: string | null;
  public_repos: number;
}
export interface GithubRepo {
  owner: string;
  name: string;
  url: string | null;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  /** A copy of somebody else's project. */
  fork: boolean;
  created_at: string;
  pushed_at: string | null;
  branch: string;
}
/** Merged pull requests in projects of other people. */
export interface Contributions {
  total: number;
  repos: { name: string; url: string | null; count: number }[];
}

/** Every method throws a GithubError when GitHub does not answer. */
export interface Github {
  /** Two requests. The 100 most recently changed repositories. */
  account(username: string): Promise<{ user: GithubUser; repos: GithubRepo[] }>;
  /** Finds renamed repositories too. */
  repo(owner: string, name: string): Promise<GithubRepo>;
  /** Null if there is none. */
  readme(repo: GithubRepo): Promise<string | null>;
  /** Most used first. */
  languages(repo: GithubRepo): Promise<string[]>;
  contributions(username: string): Promise<Contributions>;
  /** The files of the main branch. A very large project may be listed in part. */
  files(repo: GithubRepo): Promise<{ path: string; size: number }[]>;
  /** Comes from GitHub's file server, which does not count towards the hourly limit. */
  file(repo: GithubRepo, path: string): Promise<string>;
}

export class GithubError extends Error {
  constructor(readonly kind: "missing" | "limit" | "failed", message: string, readonly until: Date | null = null) {
    super(message);
  }
}

const API = "https://api.github.com";
const FILES = "https://raw.githubusercontent.com";
const MAX_FILE_BYTES = 200_000;
const USERNAME = /^[a-z\d][a-z\d-]{0,38}$/i;
const REPO = /^(?!\.{1,2}$)[\w.-]{1,100}$/;

function get(path: string, accept = "application/vnd.github+json"): Promise<Response> {
  const token = process.env.GITHUB_TOKEN;
  return request(`${API}${path}`, { Accept: accept, ...(token && { Authorization: `Bearer ${token}` }) });
}

async function request(url: string, headers: Record<string, string> = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    throw new GithubError("failed", "GitHub could not be reached");
  }
  if (response.ok) return response;
  void response.body?.cancel();
  if (response.status === 404) throw new GithubError("missing", "GitHub has no such page");
  if (response.status === 403 || response.status === 429) throw new GithubError("limit", "GitHub's request limit is reached", resetTime(response.headers));
  throw new GithubError("failed", `GitHub returned ${response.status}`);
}

/** When GitHub will answer again, if it says so. */
function resetTime(headers: Headers): Date | null {
  const wait = Number(headers.get("retry-after"));
  if (wait > 0) return new Date(Date.now() + wait * 1000);
  const reset = Number(headers.get("x-ratelimit-reset"));
  return headers.get("x-ratelimit-remaining") === "0" && reset > 0 ? new Date(reset * 1000) : null;
}

async function json<T>(path: string): Promise<T> {
  const response = await get(path);
  try {
    return (await response.json()) as T;
  } catch {
    throw new GithubError("failed", "GitHub sent an answer that could not be read");
  }
}

/** Stops at a size, because anyone can publish a file of any length. */
async function text(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  try {
    for (let size = 0; reader && size < MAX_FILE_BYTES; ) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    await reader?.cancel();
  } catch {
    throw new GithubError("failed", "GitHub stopped answering");
  }
  return Buffer.concat(parts).subarray(0, MAX_FILE_BYTES).toString("utf8");
}

function check(username: string, repo?: string) {
  if (!USERNAME.test(username) || (repo !== undefined && !REPO.test(repo))) throw new GithubError("missing", "Not a GitHub name");
}

interface ApiUser {
  html_url: string; name: string | null; company: string | null; location: string | null; bio: string | null;
  blog: string | null; twitter_username: string | null; public_repos: number;
}
interface ApiRepo {
  name: string; html_url: string; owner?: { login: string }; description: string | null; language: string | null; stargazers_count: number;
  forks_count?: number; fork: boolean; created_at: string; pushed_at: string | null; default_branch?: string;
}

const toRepo = (r: ApiRepo, owner: string): GithubRepo => ({
  owner: r.owner?.login ?? owner, name: r.name, url: r.html_url, description: r.description, language: r.language,
  stars: r.stargazers_count, forks: r.forks_count ?? 0, fork: r.fork, created_at: r.created_at, pushed_at: r.pushed_at,
  branch: r.default_branch ?? "main",
});
const at = (repo: GithubRepo) => {
  check(repo.owner, repo.name);
  return `/repos/${repo.owner}/${repo.name}`;
};

export const liveGithub: Github = {
  async account(username) {
    check(username);
    const [user, repos] = await Promise.all([
      json<ApiUser>(`/users/${username}`),
      json<ApiRepo[]>(`/users/${username}/repos?sort=pushed&per_page=100`),
    ]);
    return {
      user: {
        url: user.html_url, name: user.name, company: user.company, location: user.location, bio: user.bio,
        website: user.blog || null,
        x_url: user.twitter_username ? `https://x.com/${user.twitter_username}` : null,
        public_repos: user.public_repos,
      },
      repos: repos.map((repo) => toRepo(repo, username)),
    };
  },
  async repo(owner, name) {
    check(owner, name);
    return toRepo(await json<ApiRepo>(`/repos/${owner}/${name}`), owner);
  },
  async readme(repo) {
    try {
      return await text(await get(`${at(repo)}/readme`, "application/vnd.github.raw+json"));
    } catch (error) {
      if (error instanceof GithubError && error.kind === "missing") return null;
      throw error;
    }
  },
  async languages(repo) {
    const bytes = await json<Record<string, number>>(`${at(repo)}/languages`);
    return Object.entries(bytes).sort(([, a], [, b]) => b - a).map(([language]) => language);
  },
  async contributions(username) {
    check(username);
    const query = encodeURIComponent(`type:pr is:merged author:${username} -user:${username}`);
    const { total_count, items } = await json<{ total_count: number; items: { repository_url: string }[] }>(`/search/issues?q=${query}&per_page=100`);
    const counts = new Map<string, number>();
    for (const { repository_url } of items) {
      const name = repository_url.split("/").slice(-2).join("/");
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const repos = [...counts].sort(([, a], [, b]) => b - a).map(([name, count]) => ({ name, url: `https://github.com/${name}`, count }));
    return { total: total_count, repos };
  },
  async files(repo) {
    const { tree } = await json<{ tree: { path: string; type: string; size?: number }[] }>(`${at(repo)}/git/trees/${encodeURIComponent(repo.branch)}?recursive=1`);
    return tree.filter(({ type }) => type === "blob").map(({ path, size }) => ({ path, size: size ?? 0 }));
  },
  async file(repo, path) {
    check(repo.owner, repo.name);
    const encoded = [...repo.branch.split("/"), ...path.split("/")].map(encodeURIComponent).join("/");
    return text(await request(`${FILES}/${repo.owner}/${repo.name}/${encoded}`));
  },
};

/** What an invented account holds. */
export interface MockAccount {
  user: GithubUser;
  repos: (GithubRepo & { readme: string | null; languages: string[]; files?: Record<string, string> })[];
  contributions: Contributions;
}

/** Answers from invented accounts, by username. Makes no requests. */
export function mockGithub(accounts: Record<string, MockAccount>): Github {
  const account = (username: string) => {
    const found = Object.entries(accounts).find(([name]) => name.toLowerCase() === username.toLowerCase())?.[1];
    if (!found) throw new GithubError("missing", "No such invented account");
    return found;
  };
  const repo = (owner: string, name: string) => {
    const found = account(owner).repos.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (!found) throw new GithubError("missing", "No such invented project");
    return found;
  };
  return {
    account: async (username) => account(username),
    repo: async (owner, name) => repo(owner, name),
    readme: async ({ owner, name }) => repo(owner, name).readme,
    languages: async ({ owner, name }) => repo(owner, name).languages,
    contributions: async (username) => account(username).contributions,
    files: async ({ owner, name }) => Object.entries(repo(owner, name).files ?? {}).map(([path, content]) => ({ path, size: content.length })),
    file: async ({ owner, name }, path) => {
      const content = repo(owner, name).files?.[path];
      if (content === undefined) throw new GithubError("missing", "No such invented file");
      return content;
    },
  };
}
