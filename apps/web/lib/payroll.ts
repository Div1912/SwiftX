// Reads a payroll file (CSV, TSV or .xlsx) in the browser into rows of text. Nothing is uploaded anywhere.
export interface PayRow { who: string; name: string; amount: string; days: string; cliff: string }

const HEADERS: Record<keyof PayRow, string[]> = {
  who: ["wallet", "walletaddress", "address", "stellaraddress", "publickey", "account", "recipient", "id", "universalid", "switchid", "walletorid"],
  name: ["name", "employee", "employeename", "person", "fullname", "label"],
  amount: ["amount", "salary", "pay", "usdc", "amountusdc", "salaryusdc", "payusdc", "netpay", "payment", "monthlysalary"],
  days: ["days", "cycle", "cycledays", "cyclelength", "period", "perioddays"],
  cliff: ["cliff", "cliffdays"],
};
const FIELDS = Object.keys(HEADERS) as (keyof PayRow)[];
const looksLikeWho = (s: string) => /^[GC][A-Z2-7]{55}$/.test(s) || /@switch$/i.test(s);

/** "$1,250.50 USDC" -> "1250.50". Spreadsheets can store 100.1 as 100.09999999999999, so round at 7 places, in integers. */
export function cleanAmount(s: string): string {
  const t = s.replace(/usdc|[$,\s]/gi, "");
  const m = /^(\d+)\.(\d{8,})$/.exec(t);
  if (!m) return t;
  const scaled = (BigInt(m[1] + m[2].slice(0, 8)) + 5n) / 10n;
  const out = scaled.toString().padStart(8, "0");
  return `${out.slice(0, -7)}.${out.slice(-7)}`.replace(/\.?0+$/, "");
}

function parseDelimited(text: string): string[][] {
  const first = text.slice(0, text.indexOf("\n") + 1 || text.length);
  const sep = ["\t", ";", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** An .xlsx file is a zip of XML files. Only the first sheet and the shared strings are read. */
async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const view = new DataView(buf), bytes = new Uint8Array(buf), utf8 = new TextDecoder();
  let end = buf.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("That is not a readable .xlsx file.");
  const files = new Map<string, () => Promise<string>>();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(p + 10, true), size = view.getUint32(p + 20, true), nameLen = view.getUint16(p + 28, true), local = view.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + size);
    files.set(name, async () => (method === 0 ? utf8.decode(data) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text()));
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  const xml = async (name: string) => new DOMParser().parseFromString((await files.get(name)?.()) ?? "<x/>", "application/xml");
  const sheet = [...files.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0];
  if (!sheet) throw new Error("That .xlsx file has no sheet.");
  const textOf = (el: Element) => [...el.getElementsByTagName("t")].map((t) => t.textContent ?? "").join("");
  const shared = [...(await xml("xl/sharedStrings.xml")).getElementsByTagName("si")].map(textOf);
  return [...(await xml(sheet)).getElementsByTagName("row")].map((r) => {
    const out: string[] = [];
    for (const c of r.getElementsByTagName("c")) {
      const col = [...(c.getAttribute("r") ?? "A").replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      const type = c.getAttribute("t");
      out[col] = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? textOf(c) : v;
    }
    return Array.from(out, (x) => x ?? "");
  });
}

/** Columns are matched by header name; without headers they are recognised by what is in them. */
export function toPayRows(table: string[][]): PayRow[] {
  const rows = table.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (!rows.length) return [];
  const keys = rows[0].map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const col = Object.fromEntries(FIELDS.map((f) => [f, keys.findIndex((k) => HEADERS[f].includes(k))])) as Record<keyof PayRow, number>;
  const hasHeader = col.who >= 0 || col.amount >= 0;
  if (!hasHeader) {
    const sample = rows[0];
    col.who = sample.findIndex(looksLikeWho);
    col.amount = sample.findIndex((c, i) => i !== col.who && /^\d+(\.\d+)?$/.test(cleanAmount(c)));
    col.name = sample.findIndex((c, i) => i !== col.who && i !== col.amount && /[a-z]/i.test(c));
    col.days = col.cliff = -1;
  }
  return rows.slice(hasHeader ? 1 : 0).map((r) => {
    const at = (f: keyof PayRow) => (col[f] >= 0 ? r[col[f]] ?? "" : "");
    return { who: at("who"), name: at("name"), amount: cleanAmount(at("amount")), days: at("days") || "30", cliff: at("cliff") || "0" };
  });
}

export async function readPayrollFile(file: File): Promise<PayRow[]> {
  if (file.size > 2_000_000) throw new Error("The file is larger than 2 MB.");
  if (/\.xls$/i.test(file.name)) throw new Error("Old .xls files are not supported. Save it as .xlsx or CSV.");
  const rows = toPayRows(/\.xlsx$/i.test(file.name) ? await parseXlsx(await file.arrayBuffer()) : parseDelimited((await file.text()).replace(/^\uFEFF/, "")));
  if (!rows.length) throw new Error("No rows were found in that file.");
  if (rows.length > 200) throw new Error("A payroll file can have at most 200 people.");
  return rows;
}
