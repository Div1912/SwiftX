// The share card: a picture of your jump, so a friend sees the time before any words.
export async function shareCard(o: { ms: number; name: string; rival?: { name: string; ms: number } | null }): Promise<Blob> {
  const W = 1080, H = 1350, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  const bg = g.createRadialGradient(W / 2, 0, 50, W / 2, H * 0.3, H);
  bg.addColorStop(0, "#3b2a7a"); bg.addColorStop(0.55, "#1a1440"); bg.addColorStop(1, "#0c0a22");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(255,255,255,${0.2 + Math.random() * 0.5})`; g.fillRect(Math.random() * W, Math.random() * H * 0.6, 3, 3); }
  // the pools
  const pool = (x: number, top: string, bot: string, label: string) => {
    const gr = g.createLinearGradient(0, 900, 0, 1060); gr.addColorStop(0, top); gr.addColorStop(1, bot);
    g.fillStyle = gr; g.beginPath(); g.roundRect(x, 900, 380, 160, 40); g.fill();
    g.fillStyle = "#fff"; g.font = "700 44px system-ui"; g.textAlign = "center"; g.fillText(label, x + 190, 1035);
  };
  pool(60, "#ff8a8a", "#d4405a", "Pool A"); pool(640, "#7ef0c0", "#1fae7a", "Pool B");
  g.strokeStyle = "#1a0a10"; g.lineWidth = 8; g.beginPath(); g.moveTo(210, 900); g.lineTo(240, 1040); g.moveTo(300, 900); g.lineTo(270, 1030); g.stroke();
  // the jump arc and the coin on Pool B
  g.setLineDash([18, 18]); g.strokeStyle = "#ffe06699"; g.lineWidth = 6; g.beginPath(); g.moveTo(250, 860); g.quadraticCurveTo(540, 560, 830, 790); g.stroke(); g.setLineDash([]);
  const cx = 830, cy = 790, r = 95;
  const cg = g.createRadialGradient(cx - 30, cy - 35, 10, cx, cy, r); cg.addColorStop(0, "#fff3b0"); cg.addColorStop(0.55, "#ffc93c"); cg.addColorStop(1, "#e08e00");
  g.fillStyle = cg; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.strokeStyle = "#b86e00"; g.lineWidth = 8; g.stroke();
  g.fillStyle = "#1b1b2b"; g.beginPath(); g.roundRect(cx - 58, cy - 30, 48, 26, 10); g.roundRect(cx + 10, cy - 30, 48, 26, 10); g.fill();
  g.strokeStyle = "#1b1b2b"; g.lineWidth = 9; g.lineCap = "round"; g.beginPath(); g.arc(cx, cy + 12, 36, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
  // the words
  g.textAlign = "center"; g.fillStyle = "#c9c5ff"; g.font = "600 52px system-ui";
  g.fillText(o.rival && o.ms < o.rival.ms ? `${o.name} beat ${o.rival.name}` : `${o.name} jumped in`, W / 2, 170);
  g.fillStyle = "#7ef0c0"; g.shadowColor = "#1fae7a"; g.shadowBlur = 40; g.font = "900 230px ui-monospace, monospace";
  g.fillText(`${(o.ms / 1000).toFixed(2)}s`, W / 2, 400); g.shadowBlur = 0;
  g.fillStyle = "#ffe066"; g.font = "900 84px system-ui"; g.fillText("BEAT ME", W / 2, 540);
  g.fillStyle = "#8f8ac0"; g.font = "500 38px system-ui";
  g.fillText("A real Blend loan, moved on Stellar by SWITCH", W / 2, 1180);
  g.fillStyle = "#fff"; g.font = "800 46px system-ui"; g.fillText("SWITCH", W / 2, 1260);
  return new Promise((res) => c.toBlob((b) => res(b!), "image/png"));
}
