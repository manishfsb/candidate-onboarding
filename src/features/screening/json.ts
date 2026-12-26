/** For jsonb columns. Postgres refuses the null character, which damaged files can contain. */
export const dbJson = (value: unknown) =>
  JSON.stringify(value, (_key, item) => (typeof item === "string" ? item.replaceAll("\0", "") : item));
