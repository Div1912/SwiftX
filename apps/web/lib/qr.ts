// QR code generator (byte mode, error correction L, versions 1-14) and pay-payload parser. No dependencies.
// The generator is checked in development by decoding its output with jsqr; the scanner uses jsqr in QrModals.tsx.
import { StrKey } from "@stellar/stellar-sdk";
import { parsePayLink } from "../../../sdk/delegate";
import { parseUnits } from "../../../sdk/positions";
import { parseEmv } from "./emvco";

// ---------- Reed-Solomon over GF(256) ----------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
function rsGenerator(deg: number): number[] {
  let g = [1];
  for (let i = 0; i < deg; i++) { const n = new Array(g.length + 1).fill(0); g.forEach((c, j) => { n[j] ^= c; n[j + 1] ^= mul(c, EXP[i]); }); g = n; }
  return g;
}
function rsRemainder(data: number[], deg: number): number[] {
  const g = rsGenerator(deg), r = new Array(deg).fill(0);
  for (const b of data) { const f = b ^ r.shift()!; r.push(0); if (f) for (let i = 0; i < deg; i++) r[i] ^= mul(g[i + 1], f); }
  return r;
}

// ---------- version tables (error correction level L) ----------
// [ec codewords per block, blocks of group 1, data per block g1, blocks of group 2, data per block g2]
const L_TABLE: Record<number, [number, number, number, number, number]> = {
  1: [7, 1, 19, 0, 0], 2: [10, 1, 34, 0, 0], 3: [15, 1, 55, 0, 0], 4: [20, 1, 80, 0, 0], 5: [26, 1, 108, 0, 0], 6: [18, 2, 68, 0, 0], 7: [20, 2, 78, 0, 0],
  8: [24, 2, 97, 0, 0], 9: [30, 2, 116, 0, 0], 10: [18, 2, 68, 2, 69], 11: [20, 4, 81, 0, 0], 12: [24, 2, 92, 2, 93], 13: [26, 4, 107, 0, 0], 14: [30, 3, 115, 1, 116],
};
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50], 11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66] };
const dataCap = (v: number) => { const [, b1, d1, b2, d2] = L_TABLE[v]; return b1 * d1 + b2 * d2; };

function bch(value: number, poly: number, bits: number): number {
  let r = value << bits;
  const top = (n: number) => 31 - Math.clz32(n);
  while (r !== 0 && top(r) >= top(poly)) r ^= poly << (top(r) - top(poly));
  return (value << bits) | r;
}

/** QR matrix (true = dark) for a UTF-8 string. Throws when the text is longer than version 14 holds (about 450 bytes). */
export function qrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 0;
  for (let v = 1; v <= 14; v++) { const cc = v < 10 ? 8 : 16; if (4 + cc + bytes.length * 8 <= dataCap(v) * 8) { version = v; break; } }
  if (!version) throw new Error("Too much text for a QR code");
  const size = version * 4 + 17;

  // bit stream
  const bits: number[] = [];
  const put = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, version < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const cap = dataCap(version) * 8;
  put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  // split into blocks, add error correction, interleave
  const [ec, b1, d1, b2, d2] = L_TABLE[version];
  const blocks: number[][] = [], ecs: number[][] = [];
  let pos = 0;
  for (let i = 0; i < b1 + b2; i++) { const n = i < b1 ? d1 : d2; const blk = data.slice(pos, pos + n); pos += n; blocks.push(blk); ecs.push(rsRemainder(blk, ec)); }
  const out: number[] = [];
  for (let i = 0; i < Math.max(d1, d2); i++) blocks.forEach((b) => { if (i < b.length) out.push(b[i]); });
  for (let i = 0; i < ec; i++) ecs.forEach((e) => out.push(e[i]));
  const stream: number[] = []; out.forEach((b) => { for (let i = 7; i >= 0; i--) stream.push((b >>> i) & 1); });

  // function patterns
  const m: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = dark; fn[y][x] = true; } };
  const finder = (cx: number, cy: number) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const ap = ALIGN[version];
  ap.forEach((cy, i) => ap.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const drawFormat = (mask: number) => {
    const f = bch((0b01 << 3) | mask, 0x537, 10) ^ 0x5412; // level L = 01
    const bit = (i: number) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    const v = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const b = ((v >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, b); set(c, a, b); }
  }

  // place data
  const grid = m.map((r) => r.slice());
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, upward = ((right + 1) & 2) === 0, y = upward ? size - 1 - vert : vert;
      if (!fn[y][x] && i < stream.length) grid[y][x] = stream[i++] === 1;
    }
  }

  // choose the mask with the lowest penalty
  const maskFn = [(x: number, y: number) => (x + y) % 2 === 0, (_: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0, (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  const build = (mask: number) => { const g = grid.map((r, y) => r.map((v, x) => (fn[y][x] ? m[y][x] : v !== maskFn[mask](x, y)))); return g; };
  const penalty = (g: boolean[][]) => {
    let p = 0;
    const line = (get: (k: number) => boolean) => {
      let run = 1;
      for (let k = 1; k < size; k++) { if (get(k) === get(k - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
    };
    for (let a = 0; a < size; a++) { line((k) => g[a][k]); line((k) => g[k][a]); }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (g[y][x] === g[y][x + 1] && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 1][x + 1]) p += 3;
    const pat = [true, false, true, true, true, false, true, false, false, false, false];
    const at = (get: (k: number) => boolean, s: number, rev: boolean) => pat.every((v, k) => get(s + k) === (rev ? pat[10 - k] : v));
    for (let a = 0; a < size; a++) for (let s = 0; s <= size - 11; s++) {
      if (at((k) => g[a][k], s, false) || at((k) => g[a][k], s, true)) p += 40;
      if (at((k) => g[k][a], s, false) || at((k) => g[k][a], s, true)) p += 40;
    }
    const dark = g.flat().filter(Boolean).length, k = Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1;
    return p + k * 10;
  };
  let best = 0, bestP = Infinity;
  for (let mask = 0; mask < 8; mask++) { const p = penalty(build(mask)); if (p < bestP) { bestP = p; best = mask; } }
  const final = build(best);
  // write the format bits for the chosen mask into the final grid
  const saved = m.map((r) => r.slice());
  drawFormat(best);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (fn[y][x]) final[y][x] = m[y][x];
  m.forEach((r, y) => r.forEach((_, x) => { m[y][x] = saved[y][x]; }));
  return final;
}

/** SVG markup string for a QR code, with a 4-module quiet zone. */
export function qrSvg(text: string, px = 220): string {
  const g = qrMatrix(text), n = g.length, q = 4, total = n + q * 2;
  let d = "";
  g.forEach((row, y) => { let x = 0; while (x < n) { if (!row[x]) { x++; continue; } let w = 1; while (x + w < n && row[x + w]) w++; d += `M${x + q} ${y + q}h${w}v1h-${w}z`; x += w; } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#14121c"/></svg>`;
}

// ---------- what a scanned QR can contain ----------
export interface ScanResult { to: string; amount?: string; label?: string; vault?: string; note?: string; emv?: string /* a local bank QR, paid through its own tab */ }
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const cleanLabel = (s: string | null | undefined) => (s ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40) || undefined;
const okAmount = (a: string | null | undefined) => (a && (parseUnits(a, 7) ?? 0n) > 0n ? a : undefined);

/** Understands: a plain G/C address, a Stellar pay URI (web+stellar:pay?destination=…), and a SWITCH pay link (?to=…&vault=…). Returns null for anything else. */
export function parseScan(raw: string): ScanResult | null {
  const text = raw.trim();
  if (validAddr(text)) return { to: text };
  if (text.startsWith("000201")) return typeof parseEmv(text) === "string" ? null : { to: "", emv: text };
  // Stellar URI (SEP-7)
  const sep7 = /^(?:web\+stellar|stellar):pay\?(.+)$/i.exec(text);
  if (sep7) {
    const q = new URLSearchParams(sep7[1]);
    const to = q.get("destination") ?? "";
    if (!validAddr(to)) return null;
    const asset = q.get("asset_code");
    return { to, amount: okAmount(q.get("amount")), label: cleanLabel(q.get("msg") ?? q.get("memo")), note: asset && asset.toUpperCase() !== "USDC" ? `This code asks for ${asset}. SWITCH pays USDC.` : undefined };
  }
  // SWITCH pay link: any URL (or bare query) carrying to= / vault=
  let search = "";
  try { search = new URL(text).search; } catch { if (text.startsWith("?")) search = text; }
  if (search) {
    const p = parsePayLink(search);
    if (p.to) return { to: p.to, amount: p.amount, label: p.label, vault: p.vault };
  }
  return null;
}
