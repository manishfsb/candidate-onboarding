/** Profile links as people type them: a full address, one without "https://", or only a username. */
export type Site = "linkedin" | "github" | "x";

const SITES: Record<Site, { base: string; host: RegExp; username: RegExp; path: RegExp }> = {
  linkedin: {
    base: "https://www.linkedin.com/in/", host: /(^|\.)linkedin\.com$/,
    username: /^[\p{L}\p{N}%_-]{3,100}$/u, path: /^\/in\/([^/]+)(\/|$)/,
  },
  github: {
    base: "https://github.com/", host: /^(www\.)?github\.com$/,
    username: /^[a-z\d][a-z\d-]{0,38}$/i, path: /^\/(?!(?:orgs|topics|search|sponsors)\/?$)([a-z\d-]+)\/?$/i,
  },
  x: {
    base: "https://x.com/", host: /^(www\.|mobile\.)?(x|twitter)\.com$/,
    username: /^\w{1,15}$/, path: /^\/(?!(?:home|search|explore|i|share|intent)\/?$)(\w{1,15})\/?$/i,
  },
};
/** Words people type for "nothing", and the text of links such as "GitHub", which is not the account github.com/GitHub. */
const NOT_A_USERNAME = /^(none|null|nil|n-?a|no|yes|linked-?in|git-?hub|twitter|x|profile|portfolio|website|link|here|url)$/i;

/** Completes a username or a short address. Anything else is returned as it is, for the caller to check. */
export function completeLink(site: Site, typed: string): string {
  const text = typed.trim();
  if (/^[a-z][a-z\d+.-]*:/i.test(text)) return text;
  const username = text.replace(new RegExp(`^/?(?:${site}/)?(?:in/)?@?`, "i"), "").replace(/\/$/, "");
  if (SITES[site].username.test(username) && !NOT_A_USERNAME.test(username)) return SITES[site].base + username;
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#]\S*)?$/u.test(text) ? `https://${text}` : text;
}

/** The plain profile address, without extras such as a language or tracking code. Null if it is not a profile. */
export function profileAddress(site: Site, link: string): string | null {
  if (!URL.canParse(link)) return null;
  const url = new URL(link);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !SITES[site].host.test(url.hostname)) return null;
  const username = SITES[site].path.exec(url.pathname)?.[1];
  return username ? SITES[site].base + username : null;
}

/** The first link that is a profile on this site. */
export const findProfile = (site: Site, links: string[]) =>
  links.map((link) => profileAddress(site, link)).find((address) => address !== null) ?? null;
