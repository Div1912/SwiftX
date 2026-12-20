// A small text-only PDF writer (Helvetica, A4) for receipts and statements. No dependencies.
// Characters outside printable ASCII are replaced, so write "INR", not the rupee sign.

const clean = (s: string) => s.replace(/[•]/g, "*").replace(/[…]/g, "...").replace(/[–—·]/g, "-").replace(/₹/g, "INR ").replace(/[^\x20-\x7e]/g, "?");
const esc = (s: string) => clean(s).replace(/[\\()]/g, (c) => `\\${c}`);
/** Long lines wrap at a fixed width, which suits the hashes and addresses these documents carry. */
const wrap = (line: string, max = 92) => (line.length <= max ? [line] : line.match(new RegExp(`.{1,${max}}`, "g"))!);

export function textPdf(title: string, lines: string[]): Blob {
  const rows = lines.flatMap((l) => wrap(l)), per = 48;
  const pages = Array.from({ length: Math.max(1, Math.ceil(rows.length / per)) }, (_, i) => rows.slice(i * per, (i + 1) * per));
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((page, i) => {
    const content = `BT /F1 16 Tf 48 794 Td (${esc(title)}) Tj /F1 10 Tf 0 -28 Td ${page.map((l) => `(${esc(l)}) Tj 0 -15 Td`).join(" ")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: "application/pdf" });
}

export function download(name: string, data: Blob | string, type = "text/plain") {
  const url = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type }) : data);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
