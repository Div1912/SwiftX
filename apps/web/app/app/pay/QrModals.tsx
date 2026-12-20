"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { payLinkQuery } from "../../../../../sdk/delegate";
import { parseUnits } from "../../../../../sdk/positions";
import { parseScan, qrSvg, type ScanResult } from "../../../lib/qr";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose} className="qr-modal-backdrop"
      style={{ position: "fixed", inset: 0, zIndex: 80, background: "rgba(24,18,44,.45)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", padding: 16 }}>
      <div className="card qr-modal-card" onClick={(e) => e.stopPropagation()} style={{ width: "min(440px, 100%)", maxHeight: "92vh", overflow: "auto" }}>
        <div className="card-head"><h2>{title}</h2><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

/** Real-time camera scanner (rear camera preferred) plus an image upload fallback. Every stream is stopped on close and on unmount. */
export function ScanModal({ onResult, onClose }: { onResult: (r: ScanResult) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [camera, setCamera] = useState<"starting" | "on" | "off">("starting");
  const done = useRef(false);

  const accept = (text: string): boolean => {
    const r = parseScan(text);
    if (!r) { setMsg("That QR is not a payment code SWITCH knows. Scan a Stellar address or pay link, or a bank QR such as VietQR or PIX."); return false; }
    if (done.current) return true;
    done.current = true;
    onResult(r);
    return true;
  };

  useEffect(() => {
    let stream: MediaStream | null = null, raf = 0, stopped = false, last = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setCamera("off"); setMsg("This browser cannot open the camera here (it needs https). Use Upload QR image."); return; }
      try {
        const jsQR = (await import("jsqr")).default;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = stream; v.setAttribute("playsinline", "true"); await v.play();
        setCamera("on");
        const tick = (now: number) => {
          if (stopped) return;
          raf = requestAnimationFrame(tick);
          if (now - last < 120 || v.readyState < 2 || !ctx || !v.videoWidth) return; // ~8 scans a second is plenty
          last = now;
          const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
          canvas.width = w; canvas.height = h;
          ctx.drawImage(v, 0, 0, w, h);
          const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
          if (hit?.data && accept(hit.data)) stopped = true;
        };
        raf = requestAnimationFrame(tick);
      } catch (e) {
        setCamera("off");
        const n = (e as DOMException).name;
        setMsg(n === "NotAllowedError" ? "Camera permission was denied. Allow it in the browser, or use Upload QR image." : n === "NotFoundError" ? "No camera found. Use Upload QR image." : "Could not start the camera. Use Upload QR image.");
      }
    })();
    return () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); if (video.current) video.current.srcObject = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fromFile(f: File | undefined) {
    if (!f) return;
    setMsg(null);
    try {
      const jsQR = (await import("jsqr")).default;
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      const x = c.getContext("2d")!;
      x.drawImage(bmp, 0, 0, c.width, c.height);
      const hit = jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "attemptBoth" });
      if (!hit?.data) setMsg("No QR code found in that image. Try a sharper, closer picture.");
      else accept(hit.data);
    } catch { setMsg("Could not read that image."); }
  }

  return (
    <Modal title="Scan to pay" onClose={onClose}>
      <div style={{ position: "relative", borderRadius: 20, overflow: "hidden", background: "#14121c", aspectRatio: "1 / 1", display: "grid", placeItems: "center" }}>
        <video ref={video} muted playsInline style={{ width: "100%", height: "100%", objectFit: "cover", display: camera === "on" ? "block" : "none" }} />
        {camera !== "on" && <span style={{ color: "#cfc9e8", fontSize: 14, padding: 24, textAlign: "center" }}>{camera === "starting" ? "Starting camera…" : "Camera is off"}</span>}
        {camera === "on" && <span aria-hidden style={{ position: "absolute", inset: "14%", border: "3px solid rgba(255,255,255,.9)", borderRadius: 22, boxShadow: "0 0 0 999px rgba(20,18,28,.35)" }} />}
      </div>
      {msg && <div className="alert alert-bad" style={{ marginTop: 12 }}>{msg}</div>}
      <label className="btn wide" style={{ marginTop: 12, cursor: "pointer", textAlign: "center" }}>
        Upload QR image
        <input type="file" accept="image/*" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Scanning only fills in the payment form. Nothing is sent until you press Pay and sign.</p>
    </Modal>
  );
}

/** QR for the connected wallet: just the address, or a SWITCH pay link when an amount or label is added. */
export function ReceiveModal({ address, id, onClose }: { address: string; id?: string; onClose: () => void }) {
  const [amount, setAmount] = useState(""), [label, setLabel] = useState(""), [copied, setCopied] = useState(false);
  const amountOk = amount.trim() === "" || (parseUnits(amount, 7) ?? 0n) > 0n;
  const payload = useMemo(() => {
    const a = amount.trim(), l = label.trim();
    if (!(StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address)) || !amountOk || (!a && !l)) return address;
    return `${window.location.origin}/app/pay?${payLinkQuery({ to: address, amount: a || undefined, label: l || undefined })}`;
  }, [address, amount, label, amountOk]);
  const svg = useMemo(() => { try { return qrSvg(payload, 240); } catch { return ""; } }, [payload]);
  return (
    <Modal title="Receive USDC" onClose={onClose}>
      <div style={{ display: "grid", placeItems: "center", background: "#fff", borderRadius: 20, padding: 12 }} dangerouslySetInnerHTML={{ __html: svg }} />
      {id && <p style={{ textAlign: "center", fontWeight: 700, fontSize: 20, margin: "10px 0 0" }}>{id}@switch</p>}
      <p className="mono" style={{ textAlign: "center", wordBreak: "break-all", fontSize: 12.5, margin: "10px 0" }}>{address}</p>
      <label className="field"><span className="field-l">Amount to request (optional)</span><span className="field-in"><input inputMode="decimal" placeholder="e.g. 12.5" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="unit">USDC</span></span></label>
      <label className="field"><span className="field-l">Label (optional)</span><span className="field-in"><input placeholder="Coffee, rent, invoice 12" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} /></span></label>
      {!amountOk && <div className="alert alert-bad">Amount must be a number like 12.5</div>}
      <button className="btn wide" onClick={() => { navigator.clipboard?.writeText(payload); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : payload === address ? "Copy address" : "Copy pay link"}</button>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>The payer needs USDC from the same Testnet issuer, and you need a USDC trustline to receive it. Anyone can scan this with SWITCH Pay.</p>
    </Modal>
  );
}
