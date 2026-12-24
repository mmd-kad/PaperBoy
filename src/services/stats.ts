// Run statistics and the venue histogram picture.
//
// Every finished scan records one small entry (checked / matched / delivered,
// papers per venue, papers per source); the last 30 runs are kept in KV.
// The end-of-run report and /stats show a histogram of where the delivered
// papers came from. The picture is a PNG drawn pixel by pixel right here in
// the Worker — no chart service, so nothing about the user's topics or papers
// ever leaves their own bot.

import { GLYPHS } from "./chart_font";

export const STATS_KEY = "stats:runs";
export const STATS_KEEP_RUNS = 30;

export interface RunStat {
  at: string;
  checked: number;
  matched: number;
  delivered: number;
  venues: Record<string, number>;
  sources: Record<string, number>;
}

type KVish = {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: any): Promise<void>;
};

/** The label a delivered paper counts under in the histogram. */
export function venueLabel(paper: { journal?: string; source: string; category?: string }): string {
  const journal = (paper.journal || "").trim();
  if (journal && !/^(crossref|semantic scholar|openalex|ieee)$/i.test(journal)) return journal;
  if (/^arxiv/i.test(paper.source)) return paper.category ? `arXiv ${paper.category}` : "arXiv";
  return "Other / no venue";
}

export function countBy<T>(items: T[], label: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const key = label(item);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

export async function loadRunStats(env: { PAPER_KV: KVish }): Promise<RunStat[]> {
  try {
    const raw = await env.PAPER_KV.get(STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(r => r && typeof r === "object") : [];
  } catch {
    return [];
  }
}

/** Append one run, keeping only the newest STATS_KEEP_RUNS. Returns the stored list. */
export async function recordRunStat(env: { PAPER_KV: KVish }, stat: RunStat): Promise<RunStat[]> {
  const runs = [...(await loadRunStats(env)), stat].slice(-STATS_KEEP_RUNS);
  await env.PAPER_KV.put(STATS_KEY, JSON.stringify(runs));
  return runs;
}

export interface StatsSummary {
  runs: number;
  checked: number;
  matched: number;
  delivered: number;
  venues: [string, number][];
  sources: [string, number][];
}

export function summarizeRuns(runs: RunStat[]): StatsSummary {
  const venues: Record<string, number> = {};
  const sources: Record<string, number> = {};
  let checked = 0, matched = 0, delivered = 0;
  for (const run of runs) {
    checked += run.checked || 0;
    matched += run.matched || 0;
    delivered += run.delivered || 0;
    for (const [k, v] of Object.entries(run.venues || {})) venues[k] = (venues[k] || 0) + v;
    for (const [k, v] of Object.entries(run.sources || {})) sources[k] = (sources[k] || 0) + v;
  }
  const sorted = (m: Record<string, number>): [string, number][] =>
    Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { runs: runs.length, checked, matched, delivered, venues: sorted(venues), sources: sorted(sources) };
}

// ── Drawing ─────────────────────────────────────────────────────────────────

type RGB = [number, number, number];
const BG: RGB = [255, 255, 255];
const INK: RGB = [31, 41, 55];
const MUTED: RGB = [107, 114, 128];
const GRID: RGB = [229, 231, 235];
const BAR_COLORS: RGB[] = [
  [37, 99, 235], [8, 145, 178], [5, 150, 105], [217, 119, 6],
  [220, 38, 38], [124, 58, 237], [219, 39, 119], [75, 85, 99],
];

class Canvas {
  px: Uint8Array;
  constructor(public w: number, public h: number) {
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) this.px.set(BG, i * 3);
  }
  set(x: number, y: number, c: RGB) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px.set(c, (y * this.w + x) * 3);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB) {
    for (let yy = Math.max(0, y); yy < Math.min(this.h, y + h); yy++)
      for (let xx = Math.max(0, x); xx < Math.min(this.w, x + w); xx++) this.set(xx, yy, c);
  }
  /** Horizontal bar with rounded right end. */
  bar(x: number, y: number, w: number, h: number, c: RGB) {
    const r = Math.min(h / 2, w);
    this.rect(x, y, Math.max(0, Math.round(w - r)), h, c);
    for (let yy = 0; yy < h; yy++)
      for (let xx = 0; xx < Math.ceil(r); xx++) {
        const dx = xx + 0.5, dy = yy + 0.5 - h / 2;
        if (dx * dx + dy * dy <= r * r) this.set(x + Math.round(w - r) + xx, y + yy, c);
      }
  }
  text(str: string, x: number, y: number, scale: number, c: RGB) {
    let cx = x;
    for (const ch of sanitize(str)) {
      const g = GLYPHS[ch.charCodeAt(0) - 32];
      if (!g) continue;
      const [adv, xo, yo, gw, gh, b64] = g;
      if (gw && gh) {
        const bits = base64Bytes(b64);
        for (let yy = 0; yy < gh; yy++)
          for (let xx = 0; xx < gw; xx++) {
            const bit = yy * gw + xx;
            if (bits[bit >> 3] & (0x80 >> (bit & 7)))
              this.rect(cx + Math.floor((xo + xx) * scale), y + Math.floor((yo + yy) * scale),
                Math.max(1, Math.ceil(scale)), Math.max(1, Math.ceil(scale)), c);
          }
      }
      cx += Math.round(adv * scale);
    }
    return cx - x;
  }
  textWidth(str: string, scale: number): number {
    let w = 0;
    for (const ch of sanitize(str)) {
      const g = GLYPHS[ch.charCodeAt(0) - 32];
      if (g) w += Math.round(g[0] * scale);
    }
    return w;
  }
}

/** Keep only characters the bitmap font has; fold common punctuation to ASCII. */
export function sanitize(str: string): string {
  return str
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[·•]/g, "-").replace(/→/g, "->").replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .split("").map(ch => (ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126 ? ch : "")).join("");
}

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface HistogramOptions {
  title: string;
  subtitle: string;
  /** [venue, papers], best first; the top 8 are drawn, the rest folded into "Other". */
  venues: [string, number][];
}

/** Draw the venue histogram and return PNG bytes. */
export async function renderHistogramPng(opts: HistogramOptions): Promise<Uint8Array> {
  const top = opts.venues.slice(0, 8);
  const rest = opts.venues.slice(8).reduce((n, [, v]) => n + v, 0);
  if (rest > 0) top.push(["Other venues", rest]);

  const W = 1000;
  const pad = 44;
  const labelW = 380;
  const rowH = 62;
  const headH = 128;
  const H = headH + top.length * rowH + 56;
  const c = new Canvas(W, H);

  c.text(opts.title, pad, 30, 1.25, INK);
  c.text(opts.subtitle, pad, 82, 0.82, MUTED);

  const chartX = pad + labelW;
  const chartW = W - chartX - pad - 64; // room for the count at the bar end
  const max = Math.max(1, ...top.map(([, v]) => v));
  // Gridlines at whole-paper steps (at most ~6 lines).
  const step = Math.max(1, Math.ceil(max / 6));
  for (let v = step; v <= max; v += step) {
    const x = chartX + Math.round((v / max) * chartW);
    c.rect(x, headH - 8, 1, top.length * rowH + 8, GRID);
  }
  c.rect(chartX, headH - 8, 2, top.length * rowH + 8, GRID);

  top.forEach(([venue, count], i) => {
    const y = headH + i * rowH;
    // Venue names wrap onto two lines instead of being cut short.
    const words = sanitize(venue).split(" ");
    const lines: string[] = [""];
    for (const word of words) {
      const trial = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (c.textWidth(trial, 0.74) <= labelW - 18 || lines.length >= 2) lines[lines.length - 1] = trial;
      else lines.push(word);
    }
    let last = lines[lines.length - 1];
    if (c.textWidth(last, 0.74) > labelW - 18) {
      while (last.length > 4 && c.textWidth(last + "..", 0.74) > labelW - 18) last = last.slice(0, -1).trimEnd();
      lines[lines.length - 1] = last + "..";
    }
    lines.forEach((line, li) => c.text(line, pad, y + (lines.length === 1 ? 9 : -3 + li * 27), 0.74, INK));
    const bw = Math.max(10, Math.round((count / max) * chartW));
    c.bar(chartX + 6, y + 6, bw, 34, BAR_COLORS[i % BAR_COLORS.length]);
    c.text(String(count), chartX + 6 + bw + 12, y + 9, 0.9, INK);
  });

  c.text("Paperboy", W - pad - c.textWidth("Paperboy", 0.7), H - 42, 0.7, MUTED);
  return encodePng(c);
}

// ── PNG encoding (zlib via CompressionStream, present in Workers and Node) ──

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let v = n;
    for (let k = 0; k < 8; k++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
    table[n] = v;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function encodePng(c: Canvas): Promise<Uint8Array> {
  const raw = new Uint8Array(c.h * (1 + c.w * 3));
  for (let y = 0; y < c.h; y++) raw.set(c.px.subarray(y * c.w * 3, (y + 1) * c.w * 3), y * (1 + c.w * 3) + 1);
  const stream = new Blob([raw as any]).stream().pipeThrough(new CompressionStream("deflate"));
  const idat = new Uint8Array(await new Response(stream).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, c.w);
  view.setUint32(4, c.h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
