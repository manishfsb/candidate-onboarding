import { blendsIn, lettersIn, MAX_MS, MIN_LETTERS, MIN_POINTS, tidyQuotes, WHITE, without, type Rgb } from "./hidden";

/**
 * Finds text in a Word file that is marked as hidden, tiny, or the same colour as what is behind it.
 * A background is a colour, `null` if it cannot be known (a picture, a gradient, a table style), or
 * `undefined` if nothing is set here. Text on an unknown background always counts as visible.
 */
type Background = Rgb | null | undefined;
interface Look { color?: Rgb | null; points?: number; vanish?: boolean; behind?: Background }

const attribute = (tag: string | undefined, name: string) => (tag ? new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] : undefined);
const tagIn = (xml: string, name: string) => new RegExp(`<${name}(?=[\\s/>])[^<>]*>`).exec(xml)?.[0];
const hex = (value: string | undefined): Rgb | null => {
  const digits = /^#?([0-9a-f]{6})\b/i.exec(value ?? "")?.[1];
  return digits ? [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16) / 255) as unknown as Rgb : null;
};

function shading(xml: string): Background {
  const tag = tagIn(xml, "w:shd");
  if (!tag) return undefined;
  const pattern = attribute(tag, "w:val");
  if (pattern && !["clear", "nil"].includes(pattern)) return null;
  const fill = attribute(tag, "w:fill");
  if (!fill || fill === "auto") return attribute(tag, "w:themeFill") ? null : undefined;
  return hex(fill);
}

/** What one block of properties says. Anything it does not mention stays out of the result. */
function lookOf(properties: string): Look {
  const look: Look = {};
  const color = tagIn(properties, "w:color");
  if (color) look.color = hex(attribute(color, "w:val")) ?? (attribute(color, "w:themeColor") === "background1" ? WHITE : null);
  const size = Number(attribute(tagIn(properties, "w:sz"), "w:val"));
  if (size > 0) look.points = size / 2;
  const vanish = tagIn(properties, "w:vanish");
  if (vanish) look.vanish = !/^(0|false|off)$/.test(attribute(vanish, "w:val") ?? "");
  const highlight = attribute(tagIn(properties, "w:highlight"), "w:val");
  const behind = highlight && highlight !== "none" ? (highlight === "white" ? WHITE : null) : shading(properties);
  if (behind !== undefined) look.behind = behind;
  return look;
}

function readStyles(xml: string) {
  const [defaults, ...blocks] = xml.split(/<w:style(?=\s)/);
  const styles = new Map<string, { look: Look; parent?: string; coloredTable: boolean }>();
  let normal: string | undefined;
  for (const block of blocks) {
    const id = attribute(block, "w:styleId");
    if (!id) continue;
    const head = block.slice(0, block.indexOf(">"));
    if (attribute(head, "w:type") === "paragraph" && /w:default="(1|true)"/.test(head)) normal = id;
    const table = attribute(head, "w:type") === "table";
    const fills = table ? [...block.matchAll(/<w:shd\s[^<>]*>/g)].map(([tag]) => shading(tag)) : [];
    styles.set(id, {
      look: table ? {} : lookOf(block),
      parent: attribute(tagIn(block, "w:basedOn"), "w:val"),
      coloredTable: fills.some((fill) => fill === null || (fill && !blendsIn(WHITE, fill))),
    });
  }
  const chain = (id: string | undefined) => {
    const found = [];
    for (let at = id; at && found.length < 12; at = styles.get(at)?.parent) if (styles.has(at)) found.unshift(styles.get(at)!);
    return found;
  };
  return {
    defaults: lookOf(defaults ?? ""),
    look: (id: string | undefined): Look => Object.assign({}, ...chain(id).map((style) => style.look)),
    paragraph: (id: string | undefined) => (id && styles.has(id) ? id : normal),
    /** A table style can put white headings on a dark row, which the cells themselves do not mention. */
    coloredTable: (id: string | undefined) => chain(id).some((style) => style.coloredTable),
  };
}

/** The fill of a text box. Without one, whatever lies behind it shows through, and that is unknown. */
function boxFill(properties: string): Background {
  const [fill] = properties.split("<a:ln");
  if (!fill.includes("<a:solidFill")) return null;
  const theme = attribute(tagIn(fill, "a:schemeClr"), "val");
  return theme && /^(bg1|lt1)$/.test(theme) && !fill.includes("<a:lum") ? WHITE : hex(attribute(tagIn(fill, "a:srgbClr"), "val"));
}

const FRAMES = new Set(["w:p", "w:r", "w:tc", "w:tbl", "wps:wsp", "v:shape", "v:rect", "v:roundrect", "v:oval"]);
/** Which properties belong to which frame, and what may follow inside them but describes something else. */
const PROPERTIES: Record<string, [frame: string, notMine: RegExp]> = {
  "w:rPr": ["w:r", /<w:rPrChange/], "w:pPr": ["w:p", /<w:rPr[\s>]|<w:pPrChange/], "w:tcPr": ["w:tc", /<w:tcPrChange/],
  "w:tblPr": ["w:tbl", /<w:tblPrChange/], "wps:spPr": ["wps:wsp", /$^/],
};
interface Frame { tag: string; behind: Background; look?: Look; style?: string }

const XML = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
export const unescapeXml = (text: string) => text.replace(/&(?:lt|gt|quot|apos|amp);/g, (code) => XML[code as keyof typeof XML]);

/**
 * `parts` are the document, page headers and page footers, by file name. Returns the hidden lines and
 * the parts without them, or null if there is too little to matter.
 */
export function findHiddenInDocx(parts: Record<string, string>, stylesXml: string): { quotes: string[]; cleaned: Record<string, string> } | null {
  const stopAt = Date.now() + MAX_MS;
  const styles = readStyles(stylesXml);
  // White text may lie on a dark shape that is drawn behind the page, a common look for a resume's top.
  // Everything in a page header is behind the text.
  const shapeBehind = Object.entries(parts).some(([name, xml]) =>
    /<wp:anchor\s[^<>]*behindDoc="(1|true)"|z-index:-/.test(xml) || (/header|footer/.test(name) && /<wp:anchor\s|<v:(shape|rect|roundrect|oval)\s/.test(xml)));
  const background = attribute(tagIn(parts["word/document.xml"] ?? "", "w:background"), "w:color");
  const pageColor = background && background !== "auto" ? hex(background) : WHITE;
  const page: Background = shapeBehind ? null : pageColor;

  const lines: string[] = [];
  const cleaned: Record<string, string> = {};
  for (const [name, xml] of Object.entries(parts)) {
    const frames: Frame[] = [];
    const cuts: [number, number][] = [];
    let line = "";
    const tags = /<(\/?)([\w:.-]+)([^<>]*)>|<!--/g;
    for (let match = tags.exec(xml); match; match = tags.exec(xml)) {
      if (Date.now() > stopAt) throw new Error("The Word file takes too long to check");
      if (match[0] === "<!--") {
        const end = xml.indexOf("-->", tags.lastIndex);
        if (end < 0) break;
        tags.lastIndex = end;
        continue;
      }
      const [whole, closing, tag, rest] = match;
      const empty = rest.endsWith("/");
      if (closing) {
        const at = frames.findLastIndex((frame) => frame.tag === tag);
        if (at >= 0) frames.length = at;
        if (tag === "w:p" && line) { lines.push(line); line = ""; }
        continue;
      }
      if (empty) continue;
      const frame = frames.at(-1);
      if (FRAMES.has(tag)) {
        const filled = attribute(whole, "fillcolor");
        frames.push({ tag, behind: tag.startsWith("v:") ? (filled ? hex(filled) : null) : tag === "wps:wsp" ? null : undefined });
      } else if (PROPERTIES[tag] && frame?.tag === PROPERTIES[tag][0]) {
        const end = xml.indexOf(`</${tag}>`, tags.lastIndex);
        if (end < 0) break;
        const [mine] = xml.slice(tags.lastIndex, end).split(PROPERTIES[tag][1]);
        if (tag === "wps:spPr") frame.behind = boxFill(mine);
        else {
          frame.look = lookOf(mine);
          frame.style = attribute(tagIn(mine, tag === "w:rPr" ? "w:rStyle" : tag === "w:pPr" ? "w:pStyle" : "w:tblStyle"), "w:val");
          frame.behind = frame.look.behind;
          if (tag === "w:tblPr" && frame.behind === undefined && styles.coloredTable(frame.style)) frame.behind = null;
        }
        // Changed properties repeat the same tag inside, and then the rest is skipped with the next one.
        tags.lastIndex = end;
      } else if (tag === "w:t" && frame?.tag === "w:r") {
        const from = tags.lastIndex;
        const to = xml.indexOf("</w:t>", from);
        if (to < 0) break;
        if (isHidden(frames)) {
          line += unescapeXml(xml.slice(from, to).replace(/<!\[CDATA\[|\]\]>/g, ""));
          cuts.push([from, to]);
        }
        tags.lastIndex = to;
      }
    }
    if (line) lines.push(line);
    if (cuts.length) cleaned[name] = without(xml, cuts);
  }
  // A text box is stored twice, for new and for old versions of Word.
  const unique = [...new Set(lines)];
  return lettersIn(unique.join("")) < MIN_LETTERS ? null : { quotes: tidyQuotes(unique), cleaned };

  function isHidden(frames: Frame[]): boolean {
    const run = frames.at(-1)!;
    const paragraph = styles.look(styles.paragraph(frames.findLast((frame) => frame.tag === "w:p")?.style));
    const look: Look = { ...styles.defaults, ...paragraph, ...styles.look(run.style), ...run.look };
    if (look.vanish || (look.points !== undefined && look.points < MIN_POINTS)) return true;
    if (!look.color) return false;
    // The nearest thing with a background of its own counts, from the letters outwards.
    for (const { tag, style, behind } of frames.toReversed()) {
      const inherited = tag === "w:r" ? styles.look(style).behind : tag === "w:p" ? paragraph.behind : undefined;
      const found = behind === undefined ? inherited : behind;
      if (found !== undefined) return found !== null && blendsIn(look.color, found);
    }
    return Boolean(page) && blendsIn(look.color, page!);
  }
}
