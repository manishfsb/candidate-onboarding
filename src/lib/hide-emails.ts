import { deliverTo } from "./demo-inbox";

const ADDRESS = /[\w.+-]+(?:@|%40)[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

/** Pages never show an email address. This puts the person's name in its place, also inside a longer text or a link. */
export function emailHider(people: { name: string; email: string }[]) {
  const names = new Map(people.flatMap(({ name, email }) => [email, deliverTo(email)].map((address) => [address.toLowerCase(), name] as const)));
  return (text: string) => text.replace(ADDRESS, (address) => names.get(address.replace(/%40/i, "@").toLowerCase()) ?? "[email hidden]");
}
