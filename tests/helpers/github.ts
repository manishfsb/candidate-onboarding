import type { GithubRepo, GithubUser, MockAccount } from "@/lib/adapters/github";

export const repo = (name: string, over: Partial<GithubRepo & { readme: string | null; languages: string[] }> = {}) => ({
  owner: "sam-example", name, url: `https://github.com/sam-example/${name}`, description: null, language: "Python", stars: 3, forks: 1,
  fork: false, created_at: "2023-02-01T00:00:00Z", pushed_at: "2026-05-01T00:00:00Z", branch: "main", readme: null, languages: ["Python"], ...over,
});
export const account = (repos: MockAccount["repos"], user: Partial<GithubUser> = {}): MockAccount => ({
  user: { url: "https://github.com/sam-example", name: "Sam Rivera", company: null, location: null, bio: null, website: null, x_url: null, public_repos: repos.length, ...user },
  repos, contributions: { total: 0, repos: [] },
});
