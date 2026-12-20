// EMVCo merchant-presented QR ("000201..."), the format behind VietQR, PIX, PromptPay, QR Ph and QRIS.
// Reads the few fields a payment needs and checks the CRC. Also builds the two demo codes. No dependencies.

const CURRENCIES: Record<string, string> = { "704": "VND", "986": "BRL", "764": "THB", "608": "PHP", "360": "IDR", "356": "INR" };
const NETWORKS: Record<string, string> = { VN: "VietQR", BR: "PIX", TH: "PromptPay", PH: "QR Ph", ID: "QRIS", IN: "UPI QR" };
const VN_BANKS: Record<string, string> = { "970436": "Vietcombank", "970407": "Techcombank", "970415": "VietinBank", "970418": "BIDV", "970422": "MB Bank" };

/** CRC-16/CCITT-FALSE, as EMVCo field 63 requires. */
export function crc16(s: string): string {
  let c = 0xffff;
  for (const byte of new TextEncoder().encode(s)) {
    c ^= byte << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, "0");
}

/** Tag-length-value list; null when the lengths do not add up. */
function tlv(s: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (let i = 0; i < s.length; ) {
    const tag = s.slice(i, i + 2), n = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(tag) || !Number.isInteger(n) || n < 0 || i + 4 + n > s.length) return null;
    out.set(tag, s.slice(i + 4, i + 4 + n));
    i += 4 + n;
  }
  return out;
}

export interface LocalQr {
  network: string; currency: string; country: string; bankName: string; accountName: string; accountMasked: string;
  fixedAmount?: string; // present when the code itself names the price
}
const mask = (v: string) => (v.length > 4 ? `••••${v.slice(-4)}` : "••••");

/** The parsed code, or the reason it cannot be paid. */
export function parseEmv(payload: string): LocalQr | string {
  const s = payload.trim();
  if (!s.startsWith("000201") || s.length > 512) return "That is not a bank payment QR (EMVCo codes start with 000201).";
  if (s.slice(-8, -4) !== "6304" || crc16(s.slice(0, -4)) !== s.slice(-4).toUpperCase()) return "The QR checksum does not match, so the code is damaged or altered.";
  const f = tlv(s);
  if (!f) return "That QR is not well formed.";
  const currency = CURRENCIES[f.get("53") ?? ""], country = f.get("58") ?? "", name = (f.get("59") ?? "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40);
  if (!currency) return "That QR asks for a currency SWITCH does not quote.";
  let bankName = "", account = "";
  for (let tag = 26; tag <= 51 && !account; tag++) {
    const tpl = tlv(f.get(String(tag)) ?? "");
    if (!tpl?.size) continue;
    const gui = tpl.get("00") ?? "";
    if (gui === "A000000727") { // VietQR: template 01 holds the bank BIN and the account
      const inner = tlv(tpl.get("01") ?? "");
      bankName = VN_BANKS[inner?.get("00") ?? ""] ?? `Bank ${inner?.get("00") ?? ""}`;
      account = inner?.get("01") ?? "";
    } else { bankName = gui; account = tpl.get("01") ?? tpl.get("02") ?? ""; }
  }
  if (!account) return "That QR does not name an account to pay.";
  const amount = f.get("54");
  return { network: NETWORKS[country] ?? (country || "EMVCo"), currency, country, bankName, accountName: name || "Merchant", accountMasked: mask(account), ...(amount && /^\d{1,13}(\.\d{1,2})?$/.test(amount) ? { fixedAmount: amount } : {}) };
}

const field = (tag: string, value: string) => `${tag}${String(value.length).padStart(2, "0")}${value}`;
const sealed = (body: string) => `${body}6304${crc16(body + "6304")}`;
const demo = (template: string, currency: string, amount: string, country: string, name: string, city: string) =>
  sealed(field("00", "01") + field("01", "12") + template + field("52", "5411") + field("53", currency) + field("54", amount) + field("58", country) + field("59", name) + field("60", city));

/** Two demo codes so the flow can be tried without a real merchant. The accounts are made up. */
export const SAMPLE_QRS = [
  { label: "Sample VietQR", payload: demo(field("38", field("00", "A000000727") + field("01", field("00", "970436") + field("01", "0123456789")) + field("02", "QRIBFTTA")), "704", "250000", "VN", "PHO HANOI DEMO", "HA NOI") },
  { label: "Sample PIX", payload: demo(field("26", field("00", "br.gov.bcb.pix") + field("01", "demo@switch.test")), "986", "25.00", "BR", "CAFE RIO DEMO", "RIO DE JANEIRO") },
];
