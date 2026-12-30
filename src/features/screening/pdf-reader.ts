import { deflateSync, inflateSync } from "node:zlib";

/**
 * Reads just enough of a PDF to check its text: objects, dictionaries and page drawings. Encrypted
 * files and rare compression types are left alone.
 */
export class Text { constructor(readonly bytes: string) {} }
export class Ref { constructor(readonly id: number) {} }
export type Dict = Map<string, Value>;
/** A name keeps its slash, as in "/Font". Any other string is a keyword or an operator. */
export type Value = number | string | Text | Ref | Dict | Value[];

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
const TOKEN = /[\s\0]*(?:%[^\r\n]*[\s\0]*)*(<<|>>|[[\](<{}]|\/[^\s\0()<>[\]{}/%]*|[^\s\0()<>[\]{}/%]+|[)>])/y;

export class Lexer {
  /** Where the last value starts. */
  start = 0;
  constructor(readonly source: string, public at = 0) {}

  /** The next value or operator, or undefined at the end. */
  next(): Value | undefined {
    TOKEN.lastIndex = this.at;
    const token = TOKEN.exec(this.source)?.[1];
    if (token === undefined) return undefined;
    this.at = TOKEN.lastIndex;
    const start = this.at - token.length;
    const value = token === "(" ? this.literal() : token === "<" ? this.hex() : token === "[" ? this.list("]") : token === "<<" ? this.dict() : token;
    this.start = start;
    return typeof value === "string" && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : value;
  }

  private literal(): Text {
    const { source } = this;
    let text = "";
    for (let depth = 1; this.at < source.length; this.at++) {
      const char = source[this.at];
      if (char === "\\") {
        const octal = /^[0-7]{1,3}/.exec(source.slice(this.at + 1, this.at + 4))?.[0];
        if (octal) { text += String.fromCharCode(parseInt(octal, 8) & 255); this.at += octal.length; continue; }
        const next = source[++this.at] ?? "";
        if (next === "\r" && source[this.at + 1] === "\n") this.at++;
        if (next !== "\n" && next !== "\r") text += ESCAPES[next] ?? next;
        continue;
      }
      if (char === "(") depth++;
      if (char === ")" && --depth === 0) { this.at++; break; }
      text += char;
    }
    return new Text(text);
  }

  private hex(): Text {
    const end = this.source.indexOf(">", this.at);
    const digits = this.source.slice(this.at, end < 0 ? undefined : end).replace(/[^0-9a-f]/gi, "");
    this.at = end < 0 ? this.source.length : end + 1;
    return new Text(Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex").toString("latin1"));
  }

  private list(end: string): Value[] {
    const items: Value[] = [];
    for (let item = this.next(); item !== undefined && item !== end; item = this.next()) {
      if (item === "R" && typeof items.at(-2) === "number") items.splice(-2, 2, new Ref(items.at(-2) as number));
      else items.push(item);
    }
    return items;
  }

  private dict(): Dict {
    const items = this.list(">>");
    const dict: Dict = new Map();
    for (let i = 0; i + 1 < items.length; i += 2) if (typeof items[i] === "string") dict.set(items[i] as string, items[i + 1]);
    return dict;
  }
}

/** Where a stream's bytes are in the file. */
interface Stream { dict: Dict; from: number; to: number }
const MAX_OPENED = 40_000_000;

export class PdfFile {
  private readonly raw: string;
  private readonly found = new Map<number, { source: string; at: number; stream?: [number, number] }>();
  private readonly values = new Map<number, Value | undefined>();
  private room = MAX_OPENED;
  readonly encrypted: boolean;

  constructor(private readonly bytes: Buffer) {
    this.raw = bytes.toString("latin1");
    this.encrypted = /\/Encrypt\s*(\d|<<)/.test(this.raw);
    if (!this.encrypted) this.index();
  }

  /** Notes where every object starts. A later version of an object replaces an earlier one. */
  private index() {
    const { raw } = this;
    const marks = /(\d{1,9})\s{1,3}\d{1,5}\s{1,3}obj\b|\bstream\r?\n|\bendobj\b/g;
    let open: number | null = null;
    for (let mark = marks.exec(raw); mark; mark = marks.exec(raw)) {
      if (mark[1]) {
        open = Number(mark[1]);
        this.found.set(open, { source: raw, at: marks.lastIndex });
      } else if (mark[0] === "endobj") open = null;
      else if (open !== null) {
        const to = raw.indexOf("endstream", marks.lastIndex);
        if (to < 0) break;
        this.found.get(open)!.stream = [marks.lastIndex, to];
        marks.lastIndex = to;
        const dict = this.read(open);
        if (dict instanceof Map && dict.get("/Type") === "/ObjStm") this.unpack({ dict, from: this.found.get(open)!.stream![0], to });
        open = null;
      }
    }
    this.values.clear();
  }

  private unpack(stream: Stream) {
    const source = this.open(stream);
    const [count, first] = [stream.dict.get("/N"), stream.dict.get("/First")];
    if (source === null || typeof count !== "number" || typeof first !== "number") return;
    const lexer = new Lexer(source);
    for (let i = 0; i < count; i++) {
      const [id, offset] = [lexer.next(), lexer.next()];
      if (typeof id !== "number" || typeof offset !== "number") return;
      this.found.set(id, { source, at: first + offset });
    }
  }

  private read(id: number): Value | undefined {
    const place = this.found.get(id);
    return place && new Lexer(place.source, place.at).next();
  }

  /** Follows references to the value itself. */
  get(value: Value | undefined): Value | undefined {
    for (let i = 0; value instanceof Ref && i < 10; i++) {
      if (!this.values.has(value.id)) this.values.set(value.id, this.read(value.id));
      value = this.values.get(value.id);
    }
    return value instanceof Ref ? undefined : value;
  }
  dict(value: Value | undefined): Dict | undefined {
    const found = this.get(value);
    return found instanceof Map ? found : undefined;
  }
  list(value: Value | undefined): Value[] {
    const found = this.get(value);
    return Array.isArray(found) ? found : [];
  }

  pages(): Dict[] {
    return [...this.found.keys()].map((id) => this.dict(new Ref(id))).filter((dict) => dict?.get("/Type") === "/Page") as Dict[];
  }

  stream(value: Value | undefined): Stream | null {
    if (!(value instanceof Ref)) return null;
    const place = this.found.get(value.id)?.stream;
    const dict = this.dict(value);
    return place && dict ? { dict, from: place[0], to: place[1] } : null;
  }

  private filters(dict: Dict): string[] | null {
    const filter = this.get(dict.get("/Filter"));
    // A prediction step is used for pictures and tables, not for drawings.
    if (dict.has("/DecodeParms") && this.dict(dict.get("/DecodeParms"))?.get("/Predictor")) return null;
    return filter === undefined ? [] : Array.isArray(filter) ? filter.map(String) : [String(filter)];
  }

  /** The readable contents of a stream, or null if this reader cannot open it. */
  open({ dict, from, to }: Stream): string | null {
    let data = this.bytes.subarray(from, to);
    try {
      for (const filter of this.filters(dict) ?? ["unknown"]) {
        if (filter === "/ASCII85Decode" || filter === "/A85") data = fromAscii85(data);
        else if (filter === "/FlateDecode" || filter === "/Fl") data = inflateSync(data, { maxOutputLength: Math.max(1, Math.min(this.room, 10_000_000)) });
        else return null;
        this.room -= data.length;
      }
      return data.toString("latin1");
    } catch {
      this.room -= 1_000_000;
      return null;
    }
  }

  /**
   * Puts shorter contents in the place of a stream in `copy`. The file keeps its size, so its index stays
   * correct. False if the new contents cannot be stored the same way.
   */
  replace(copy: Buffer, { dict, from, to }: Stream, contents: string): boolean {
    const filters = this.filters(dict);
    if (!filters || filters.length > 1 || (filters[0] && !/^\/(FlateDecode|Fl)$/.test(filters[0]))) return false;
    const plain = Buffer.from(contents, "latin1");
    const data = filters.length ? deflateSync(plain, { level: 9 }) : plain;
    if (data.length > to - from) return false;
    copy.fill("\n", from, to);
    data.copy(copy, from);
    return true;
  }
}

function fromAscii85(data: Buffer): Buffer {
  const text = data.toString("latin1").replace(/[\s\0]/g, "").replace(/^<~/, "").replace(/~>[^]*$/, "").replaceAll("z", "!!!!!");
  const out = Buffer.alloc(Math.ceil(text.length / 5) * 4);
  for (let i = 0, at = 0; i < text.length; i += 5, at += 4) {
    let value = 0;
    for (let n = 0; n < 5; n++) value = value * 85 + (i + n < text.length ? text.charCodeAt(i + n) - 33 : 84);
    out.writeUInt32BE(value % 2 ** 32 >>> 0, at);
  }
  return out.subarray(0, out.length - ((5 - (text.length % 5)) % 5));
}
