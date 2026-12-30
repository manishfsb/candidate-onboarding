import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("never styles two different things on the screening pages with one class name", () => {
  const css = readFileSync("src/features/screening/screening.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Rules inside @media and @supports change a class on purpose.
  const names = [...css.matchAll(/^\.([\w-]+) \{/gm)].map(([, name]) => name);
  expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
});
