/** Domains and endings reserved for examples. Mail to them never arrives anywhere. */
const RESERVED = /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i;

/**
 * Demo people have addresses such as amy@example.com. With DEMO_INBOX=you@gmail.com, their mail
 * goes to you+amy@gmail.com instead. Real addresses are never changed.
 */
export function deliverTo(email: string): string {
  const inbox = process.env.DEMO_INBOX?.trim();
  const [name, domain] = splitAddress(email);
  if (!inbox || !RESERVED.test(domain)) return email;
  const [inboxName, inboxDomain] = splitAddress(inbox);
  if (!inboxName || !inboxDomain) return email;
  const tag = name.toLowerCase().replace(/[^a-z0-9.-]+/g, "-");
  return `${inboxName}+${tag}@${inboxDomain}`;
}

/** Gmail delivers you+anything@gmail.com to you@gmail.com, and replies may drop the "+anything". */
export function sameInbox(a: string, b: string): boolean {
  return withoutTag(a) === withoutTag(b);
}

function withoutTag(email: string) {
  const [name, domain] = splitAddress(email.toLowerCase());
  return domain === "gmail.com" ? `${name.split("+")[0]}@${domain}` : `${name}@${domain}`;
}

function splitAddress(email: string): [name: string, domain: string] {
  const at = email.lastIndexOf("@");
  return [email.slice(0, Math.max(at, 0)), email.slice(at + 1)];
}
