/** Wraps untrusted text in a tag that the text itself cannot close. */
export const untrusted = (tag: string, text: string) => `<${tag}>\n${text.replaceAll("<", "&lt;")}\n</${tag}>`;

export const untrustedJson = (tag: string, value: unknown) => untrusted(tag, JSON.stringify(value, null, 2));
