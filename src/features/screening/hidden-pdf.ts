import { blendsIn, lettersIn, MAX_MS, MIN_LETTERS, MIN_POINTS, tidyQuotes, WHITE, without, type HiddenText, type Rgb } from "./hidden";
import { Lexer, PdfFile, Ref, Text, type Dict, type Value } from "./pdf-reader";

/**
 * Finds text in a PDF that is invisible, tiny, or the same colour as what is drawn behind it, and
 * takes it out. It follows the drawing steps of each page, so white text on a dark bar is visible.
 * Whenever the background is not certain (a picture, a gradient, a pattern), the text counts as visible.
 */
type Matrix = [number, number, number, number, number, number];
type Box = [left: number, bottom: number, right: number, top: number];
type Paint = Rgb | null;
interface Shape { box: Box; color: Paint; image?: boolean }
interface Font { wide: boolean; drawn: boolean; letters: Map<string, string> | null }
interface State {
  ctm: Matrix; clip: Box; fill: Paint; stroke: Paint; fillKnown: boolean; strokeKnown: boolean;
  fillAlpha: number; strokeAlpha: number; lineWidth: number; font: Font | null; size: number; leading: number; mode: number;
}
interface Part { cuts: [number, number][]; source: string; ref: Ref }
interface Page { shapes: Shape[]; waiting: { points: [number, number][]; keep: () => void }[] }

const EVERYWHERE: Box = [-1e9, -1e9, 1e9, 1e9];
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const point = (m: Matrix, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
const boxOf = (points: [number, number][]): Box => {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  return box;
};
const overlap = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const holds = (box: Box, [x, y]: [number, number]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
const corners = (m: Matrix, x: number, y: number, w: number, h: number) => [point(m, x, y), point(m, x + w, y), point(m, x, y + h), point(m, x + w, y + h)];
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
/** All four corners of the box and nothing else, however the path was written. */
const isRectangle = (points: [number, number][], box: Box) => {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
  const used = new Set(points.map(([x, y]) => (near(x, box[0]) ? 1 : near(x, box[2]) ? 2 : 0) * (near(y, box[1]) ? 1 : near(y, box[3]) ? 10 : 0)));
  return points.length <= 5 && used.size === 4 && !used.has(0);
};
const numbers = (values: Value[], count: number) => {
  const found = values.slice(-count);
  return found.length === count && found.every((value) => typeof value === "number") ? (found as number[]) : null;
};
const colorFrom = (values: Value[]): Paint => {
  const n = values.filter((value) => typeof value === "number") as number[];
  if (n.length !== values.length) return null;
  if (n.length === 1) return [n[0], n[0], n[0]];
  if (n.length === 3) return [n[0], n[1], n[2]];
  return n.length === 4 ? [(1 - n[0]) * (1 - n[3]), (1 - n[1]) * (1 - n[3]), (1 - n[2]) * (1 - n[3])] : null;
};

export function findHiddenInPdf(pdf: Buffer): { hidden: HiddenText; pdf: Buffer } | null {
  const stopAt = Date.now() + MAX_MS;
  const file = new PdfFile(pdf);
  if (file.encrypted) return null;
  const parts = new Map<number, Part>();
  const fonts = new Map<Value, Font>();
  const lines: string[] = [];
  let letters = 0;

  for (const page of file.pages()) {
    let resources: Dict | undefined;
    for (let at: Dict | undefined = page, i = 0; at && !resources && i < 20; at = file.dict(at.get("/Parent")), i++) resources = file.dict(at.get("/Resources"));
    const contents = page.get("/Contents");
    const drawn: Page = { shapes: [], waiting: [] };
    const found: { ref: Ref; cut: [number, number]; text: string; count: number; y: number; moved: boolean; kept?: boolean }[] = [];
    const state: State = {
      ctm: [1, 0, 0, 1, 0, 0], clip: EVERYWHERE, fill: [0, 0, 0], stroke: [0, 0, 0], fillKnown: true, strokeKnown: true,
      fillAlpha: 1, strokeAlpha: 1, lineWidth: 1, font: null, size: 0, leading: 0, mode: 0,
    };
    draw(Array.isArray(file.get(contents)) ? file.list(contents) : [contents as Value], resources ?? new Map(), state, 0);
    // Scanned pages carry invisible text on top of the picture, so that it can be searched.
    for (const { points, keep } of drawn.waiting) if (drawn.shapes.some(({ image, box }) => image && points.some((p) => holds(box, p)))) keep();
    const rows: { y: number; pieces: { text: string; moved: boolean }[] }[] = [];
    for (const { ref, cut, text, count, y, moved, kept } of found) {
      if (kept) continue;
      parts.get(ref.id)!.cuts.push(cut);
      letters += count;
      if (rows.at(-1)?.y === y) rows.at(-1)!.pieces.push({ text, moved });
      else rows.push({ y, pieces: [{ text, moved }] });
    }
    // Some files place every letter by itself and write the spaces too. Others only move on to the next word.
    for (const { pieces } of rows) {
      const spaced = pieces.some(({ text }) => /\s/.test(text));
      lines.push(pieces.map(({ text, moved }) => (moved && !spaced ? ` ${text}` : text)).join(""));
    }

    /** Follows one drawing. A drawing can contain others, such as a logo or a repeated header. */
    function draw(sources: Value[], resources: Dict, first: State, depth: number) {
      let s: State = first;
      const saved: State[] = [];
      let stack: Value[] = [];
      let path: [number, number][][] = [];
      let clipNext = false;
      let [tm, line]: Matrix[] = [[1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 0]];
      let moved = true;
      const named = (kind: string, name: Value | undefined) => (typeof name === "string" ? file.dict(resources.get(kind))?.get(name) : undefined);

      const paint = (color: Paint, wider = 0) => {
        const boxes = path.map(boxOf);
        for (const [i, whole] of boxes.entries()) {
          const box = overlap(whole, s.clip);
          // Only a plain rectangle is sure to have its colour everywhere. A frame can be drawn as a box in a box.
          const alone = boxes.length === 1 || (boxes.length <= 50 && !boxes.some((other, n) => n !== i && inside(whole, other)));
          const sure = alone && isRectangle(path[i], whole) ? color : null;
          if (box[0] <= box[2] && box[1] <= box[3]) drawn.shapes.push({ box: [box[0] - wider, box[1] - wider, box[2] + wider, box[3] + wider], color: sure });
        }
      };
      const endPath = () => {
        if (clipNext && path.length) s = { ...s, clip: overlap(s.clip, boxOf(path.flat())) };
        [path, clipNext] = [[], false];
      };
      const known = (space: Value | undefined) => {
        if (/^\/(Device|Cal)(Gray|RGB|CMYK)$/.test(String(space))) return true;
        const found = file.get(named("/ColorSpace", space));
        const family = String(Array.isArray(found) ? found[0] : found);
        return /^\/(ICCBased|(Device|Cal)(Gray|RGB|CMYK))$/.test(family);
      };
      const move = (x: number, y: number) => { line = multiply([1, 0, 0, 1, x, y], line); tm = line; moved = true; };

      const show = (values: Value[], ref: Ref, cut: [number, number]) => {
        const { font, size } = s;
        const place = multiply(tm, s.ctm);
        const points = Math.abs(size) * Math.min(Math.hypot(place[2], place[3]), Math.hypot(place[0], place[1]));
        const seen = new Set<string>();
        let [text, codes, shift] = ["", 0, 0];
        for (const value of values) {
          if (typeof value === "number") { shift -= (value / 1000) * size; if (value < -200) text += " "; }
          if (!(value instanceof Text)) continue;
          const step = font?.wide ? 2 : 1;
          for (let i = 0; i < value.bytes.length; i += step) {
            const code = value.bytes.slice(i, i + step);
            seen.add(code);
            codes++;
            text += font?.letters ? font.letters.get(code) ?? "" : font?.wide ? "" : code;
          }
        }
        const width = codes * size * 0.5 + shift; // Close enough to know which shape is behind it.
        const lift = size * 0.3;
        // Slightly inside the first letter, because the text may touch the edge of a neighbouring shape.
        const at = [point(multiply(line, s.ctm), lift, lift), point(place, lift, lift), point(place, width / 2, lift)];
        tm = multiply([1, 0, 0, 1, width, 0], tm);
        // Without a table of letters, only the number of different signs shows that it is text.
        const count = lettersIn(text) || (font?.wide && !font.letters && seen.size >= 5 ? codes : 0);
        const jumped = moved;
        moved = false;

        const blends = (paint: Paint, alpha: number) => at.every((p) => {
          const shape = drawn.shapes.findLast(({ box }) => holds(box, p));
          const behind = shape ? shape.color : WHITE;
          if (!paint || !behind) return false;
          return blendsIn(paint.map((v, i) => v * alpha + behind[i] * (1 - alpha)) as unknown as Rgb, behind);
        });
        const { mode } = s;
        const tiny = points < MIN_POINTS && !font?.drawn;
        const invisible = mode === 3;
        const filled = [0, 2, 4, 6].includes(mode);
        const outlined = [1, 2, 5, 6].includes(mode);
        const faint = (filled || outlined) && (!filled || blends(s.fill, s.fillAlpha)) && (!outlined || blends(s.stroke, s.strokeAlpha));
        if (!tiny && !invisible && !faint) return;
        const entry: (typeof found)[number] = { ref, cut, text, count, y: Math.round(at[1][1]), moved: jumped };
        found.push(entry);
        if (invisible && !tiny) drawn.waiting.push({ points: at, keep: () => { entry.kept = true; } });
      };

      for (const source of sources) {
        const stream = file.stream(source);
        if (!stream || !(source instanceof Ref)) continue;
        let part = parts.get(source.id);
        if (!part) {
          const opened = file.open(stream);
          if (opened === null) continue;
          parts.set(source.id, (part = { cuts: [], source: opened, ref: source }));
        }
        const lexer = new Lexer(part.source);
        let begins = -1;
        for (let token = lexer.next(); token !== undefined; token = lexer.next()) {
          if (begins < 0) begins = lexer.start;
          if (typeof token !== "string" || token.startsWith("/")) { stack.push(token); continue; }
          if (Date.now() > stopAt) throw new Error("The PDF takes too long to check");
          const cut: [number, number] = [begins, lexer.at];
          const n = (count: number) => numbers(stack, count);
          switch (token) {
            case "q": saved.push(s); s = { ...s }; break;
            case "Q": s = saved.pop() ?? s; break;
            case "cm": { const m = n(6); if (m) s = { ...s, ctm: multiply(m as Matrix, s.ctm) }; break; }
            case "w": s = { ...s, lineWidth: n(1)?.[0] ?? s.lineWidth }; break;
            case "gs": {
              const look = file.dict(named("/ExtGState", stack[0]));
              const [fill, stroke] = [file.get(look?.get("/ca")), file.get(look?.get("/CA"))];
              s = { ...s, fillAlpha: typeof fill === "number" ? fill : s.fillAlpha, strokeAlpha: typeof stroke === "number" ? stroke : s.strokeAlpha };
              break;
            }
            case "g": case "rg": case "k": s = { ...s, fill: colorFrom(stack), fillKnown: true }; break;
            case "G": case "RG": case "K": s = { ...s, stroke: colorFrom(stack), strokeKnown: true }; break;
            case "cs": s = { ...s, fillKnown: known(stack[0]), fill: known(stack[0]) ? [0, 0, 0] : null }; break;
            case "CS": s = { ...s, strokeKnown: known(stack[0]), stroke: known(stack[0]) ? [0, 0, 0] : null }; break;
            case "sc": case "scn": s = { ...s, fill: s.fillKnown ? colorFrom(stack) : null }; break;
            case "SC": case "SCN": s = { ...s, stroke: s.strokeKnown ? colorFrom(stack) : null }; break;
            case "re": { const r = n(4); if (r) path.push(corners(s.ctm, r[0], r[1], r[2], r[3])); break; }
            case "m": { const p = n(2); if (p) path.push([point(s.ctm, p[0], p[1])]); break; }
            case "l": case "c": case "v": case "y":
              for (let i = 0; i + 1 < stack.length; i += 2) {
                const p = [stack[i], stack[i + 1]];
                if (path.length && typeof p[0] === "number" && typeof p[1] === "number") path.at(-1)!.push(point(s.ctm, p[0], p[1]));
              }
              break;
            case "W": case "W*": clipNext = true; break;
            case "f": case "F": case "f*": case "B": case "B*": case "b": case "b*": paint(s.fillAlpha < 1 ? null : s.fill); endPath(); break;
            case "S": case "s": {
              // A very thick line can serve as a coloured bar.
              const wide = s.lineWidth * Math.hypot(s.ctm[2], s.ctm[3]);
              if (wide >= 6) paint(s.strokeAlpha < 1 ? null : s.stroke, wide / 2);
              endPath(); break;
            }
            case "n": endPath(); break;
            case "sh": drawn.shapes.push({ box: s.clip, color: null }); break;
            case "BI": {
              const end = /\sEI(?=\s)/g;
              end.lastIndex = lexer.at;
              lexer.at = end.exec(part.source) ? end.lastIndex : part.source.length;
              drawn.shapes.push({ box: boxOf(corners(s.ctm, 0, 0, 1, 1)), color: null, image: true });
              break;
            }
            case "Do": {
              const target = named("/XObject", stack[0]);
              const inner = file.stream(target)?.dict;
              if (inner?.get("/Subtype") === "/Image") drawn.shapes.push({ box: boxOf(corners(s.ctm, 0, 0, 1, 1)), color: null, image: true });
              else if (inner && depth < 6) {
                const m = numbers(file.list(inner.get("/Matrix")), 6) as Matrix | null;
                draw([target!], file.dict(inner.get("/Resources")) ?? resources, { ...s, ctm: m ? multiply(m, s.ctm) : s.ctm }, depth + 1);
              }
              break;
            }
            case "BT": tm = line = [1, 0, 0, 1, 0, 0]; moved = true; break;
            case "Tf": s = { ...s, font: fontOf(named("/Font", stack[0])), size: n(1)?.[0] ?? s.size }; break;
            case "TL": s = { ...s, leading: n(1)?.[0] ?? s.leading }; break;
            case "Tr": s = { ...s, mode: n(1)?.[0] ?? s.mode }; break;
            case "Td": case "TD": { const p = n(2); if (p) { move(p[0], p[1]); if (token === "TD") s = { ...s, leading: -p[1] }; } break; }
            case "Tm": { const m = n(6); if (m) { tm = line = m as Matrix; moved = true; } break; }
            case "T*": move(0, -s.leading); break;
            case "Tj": show(stack, source, cut); break;
            case "TJ": show(Array.isArray(stack[0]) ? stack[0] : [], source, cut); break;
            case "'": case '"': move(0, -s.leading); show(stack.slice(-1), source, cut); break;
          }
          stack = [];
          begins = -1;
        }
      }
    }
  }
  if (letters < MIN_LETTERS) return null;

  const copy = Buffer.from(pdf);
  let removed = true;
  for (const { cuts, source, ref } of parts.values()) {
    if (!cuts.length) continue;
    // A drawing that is used on several pages is listed once for each.
    const unique = [...new Map(cuts.map((cut) => [cut[0], cut])).values()].sort((a, b) => a[0] - b[0]);
    if (!file.replace(copy, file.stream(ref)!, without(source, unique))) removed = false;
  }
  return { hidden: { quotes: tidyQuotes(lines), removed }, pdf: copy };

  function fontOf(value: Value | undefined): Font | null {
    const dict = file.dict(value);
    if (!dict) return null;
    const saved = fonts.get(dict);
    if (saved) return saved;
    const table = file.stream(dict.get("/ToUnicode"));
    const source = table && file.open(table);
    const font: Font = { wide: dict.get("/Subtype") === "/Type0", drawn: dict.get("/Subtype") === "/Type3", letters: source ? lettersOf(source) : null };
    fonts.set(dict, font);
    return font;
  }
}

/** Reads the table that says which letter each sign of a font stands for. */
function lettersOf(source: string): Map<string, string> {
  const letters = new Map<string, string>();
  const lexer = new Lexer(source);
  const written = (text: Text) => Buffer.from(text.bytes.length % 2 ? `\0${text.bytes}` : text.bytes, "latin1").swap16().toString("utf16le");
  const code = (text: Text) => [...text.bytes].reduce((sum, char) => sum * 256 + char.charCodeAt(0), 0);
  let stack: Value[] = [];
  for (let token = lexer.next(); token !== undefined && letters.size < 70_000; token = lexer.next()) {
    if (typeof token !== "string" || token.startsWith("/")) { stack.push(token); continue; }
    if (token === "endbfchar")
      for (let i = 0; i + 1 < stack.length; i += 2) {
        const [from, to] = [stack[i], stack[i + 1]];
        if (from instanceof Text && to instanceof Text) letters.set(from.bytes, written(to));
      }
    if (token === "endbfrange")
      for (let i = 0; i + 2 < stack.length; i += 3) {
        const [from, to, target] = [stack[i], stack[i + 1], stack[i + 2]];
        if (!(from instanceof Text) || !(to instanceof Text)) continue;
        const size = from.bytes.length;
        for (let n = 0, start = code(from); start + n <= code(to) && n < 65_536; n++) {
          const value = Array.isArray(target) ? target[n] : target;
          if (!(value instanceof Text)) break;
          const text = written(value);
          const key = String.fromCharCode(...Array.from({ length: size }, (_, b) => ((start + n) >> (8 * (size - 1 - b))) & 255));
          letters.set(key, Array.isArray(target) ? text : text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + n));
        }
      }
    stack = [];
  }
  return letters;
}
