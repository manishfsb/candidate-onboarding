/** Icons this phase needs besides the dashboard's. Same grid and line width. The answers use the names in ANSWERS. */
const paths = {
  no_hire: "M7 11v9H3v-9ZM7 11l4-8q3 0 3 3v4h5q2 0 2 2l-2 6q-.5 2-2 2H7",
  strong_no: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9l6 6m0-6-6 6",
  unsure: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2q-1.1.6-1.1 1.8M12 17v.01",
  hire: "M7 11v9H3v-9ZM7 11l4-8q3 0 3 3v4h5q2 0 2 2l-2 6q-.5 2-2 2H7",
  strong_yes: "M12 20 4.5 12.5a4.8 4.8 0 0 1 7.5-6 4.8 4.8 0 0 1 7.5 6Z",
  lock: "M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  minus: "M6 12h12",
  ask: "M8 9a4 4 0 1 1 5.6 3.7q-1.6.9-1.6 3M12 20v.01",
  target: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
};
export type GlyphName = keyof typeof paths;

export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" style={name === "no_hire" ? { transform: "rotate(180deg)" } : undefined}>
      <path d={paths[name]} />
    </svg>
  );
}

export const Star = ({ size = 28 }: { size?: number }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} strokeWidth="1.6" strokeLinejoin="round">
    <path d="m12 3.2 2.6 5.5 6 .8-4.4 4.2 1.1 6L12 16.8l-5.3 2.9 1.1-6-4.4-4.2 6-.8Z" />
  </svg>
);
