// The hero object: a dark green metal SWITCH card, rendered with three.js. One coin travels from the hero to the pinned "engrave" section,
// the brief types itself onto its face as you scroll, it flips to show the terms engraved on the back, then it leaves.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (x: number, a: number, b: number) => clamp((x - a) / (b - a));

export const BRIEF = "Move my whole XLM-backed USDC loan from Pool A to Pool B, repay nothing upfront, and revert if a single check fails.";
const TERMS = ["REPAY 100.10 USDC", "MOVE 3000 XLM", "HEALTH ≥ 1.10", "LEFT BEHIND 0"];

const W = 1024, H = 646;
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { g.beginPath(); g.roundRect(x, y, w, h, r); }

/** Our own guilloche: rotated ellipses fanned around a point, clipped to the card. */
function guilloche(g: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, n: number, a: number) {
  g.lineWidth = 1.3;
  for (let k = 0; k < n; k++) {
    g.save(); g.translate(cx, cy); g.rotate((k * Math.PI) / n);
    g.beginPath(); g.ellipse(0, 0, rx, ry + (k % 3) * 6, 0, 0, Math.PI * 2);
    g.strokeStyle = `rgba(150, 232, 188, ${a * 0.6 + 0.05 * (k % 2)})`; g.stroke(); g.restore();
  }
}

/** The SWITCH mark: two arrows passing each other. */
function mark(g: CanvasRenderingContext2D, x: number, y: number, k: number, color: string) {
  g.save(); g.translate(x, y); g.scale(k, k); g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 16; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(-58, -22); g.lineTo(46, -22); g.stroke();
  g.beginPath(); g.moveTo(46, -52); g.lineTo(78, -22); g.lineTo(46, 8); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(58, 26); g.lineTo(-46, 26); g.stroke();
  g.beginPath(); g.moveTo(-46, -4); g.lineTo(-78, 26); g.lineTo(-46, 56); g.closePath(); g.fill();
  g.restore();
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number) {
  let line = "", yy = y;
  for (const w of text.split(" ")) {
    const t = line ? line + " " + w : w;
    if (g.measureText(t).width > maxW && line) { g.fillText(line, x, yy); line = w; yy += lh; } else line = t;
  }
  if (line) g.fillText(line, x, yy);
}

export interface Scene { dispose: () => void }

export function initScene(root: HTMLElement, canvas: HTMLCanvasElement): Scene | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    return null; // no WebGL: the page is still complete without the coin
  }
  const fam = getComputedStyle(root).getPropertyValue("--lp-font").trim() || "sans-serif";
  const monoFam = getComputedStyle(root).getPropertyValue("--lp-mono").trim() || "monospace";
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture; scene.environmentIntensity = 0.22;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100); camera.position.set(0, 0, 16);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x86d9b2, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.05); key.position.set(-9, 7, 3.5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xbdffdb, 0.7); rim.position.set(6, -2, -4); scene.add(rim);

  const face = (paint: (g: CanvasRenderingContext2D, arg: never) => void) => {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c); tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace;
    const draw = (arg?: unknown) => {
      g.save();
      const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#031710"); bg.addColorStop(0.5, "#0a3a29"); bg.addColorStop(1, "#02100a");
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      guilloche(g, W * 0.72, H * 0.5, 520, 150, 56, 0.16); guilloche(g, W * 0.3, H * 0.62, 300, 90, 28, 0.12);
      g.restore();
      g.lineWidth = 6; g.strokeStyle = "#d8bd74"; rr(g, 14, 14, W - 28, H - 28, 44); g.stroke();
      g.lineWidth = 2; g.strokeStyle = "rgba(216, 189, 116, 0.45)"; rr(g, 30, 30, W - 60, H - 60, 32); g.stroke();
      (paint as (g: CanvasRenderingContext2D, a: unknown) => void)(g, arg);
      tex.needsUpdate = true;
    };
    return { tex, draw };
  };
  const front = face((g, txt: string) => {
    mark(g, 118, 120, 0.62, "#e6c878");
    g.fillStyle = "#f1fff7"; g.textAlign = "left"; g.textBaseline = "middle"; g.font = `600 44px ${fam}`; g.fillText("SWITCH", 176, 120);
    g.font = `500 24px ${monoFam}`; g.textAlign = "right"; g.fillText("BLEND V2 · TESTNET", W - 72, 120);
    // chip
    g.fillStyle = "#e0c272"; rr(g, 72, 228, 120, 92, 16); g.fill(); g.lineWidth = 2.5; g.strokeStyle = "#7d6228"; g.stroke();
    g.beginPath(); g.moveTo(72, 274); g.lineTo(192, 274); g.moveTo(112, 228); g.lineTo(112, 320); g.moveTo(152, 228); g.lineTo(152, 320); g.stroke();
    g.fillStyle = "#f1fff7"; g.textAlign = "left"; g.textBaseline = "alphabetic";
    if (txt) { g.font = `600 46px ${fam}`; wrap(g, txt, 236, 262, W - 236 - 72, 58); }
    else { g.font = `600 78px ${fam}`; g.fillText("Pool A → Pool B", 236, 292); }
    g.font = `500 24px ${monoFam}`; g.fillStyle = "#a9ddc3"; g.fillText("ONE TRANSACTION · ATOMIC MIGRATION", 72, H - 92);
    g.textAlign = "right"; g.fillText("UNAUDITED", W - 72, H - 92);
  });
  const back = face((g, lines: string[]) => {
    g.fillStyle = "#020b07"; g.fillRect(0, 86, W, 120);
    g.fillStyle = "#e6c878"; g.textAlign = "left"; g.textBaseline = "middle"; g.font = `500 26px ${monoFam}`; g.fillText("YOUR MOVE", 72, 262);
    g.fillStyle = "#f1fff7"; g.font = `600 58px ${fam}`; lines.forEach((l, i) => g.fillText(l, 72, 330 + i * 70));
    g.fillStyle = "#e8f6ee"; rr(g, 72, H - 130, W - 144, 56, 12); g.fill();
    g.fillStyle = "#10372a"; g.font = `600 22px ${monoFam}`; g.textAlign = "center"; g.fillText("SIGNED ONCE · CHECKED ON CHAIN · ALL OR NOTHING", W / 2, H - 102);
  });
  const idleText = () => front.draw("");
  idleText(); back.draw(TERMS);
  document.fonts?.ready.then(() => { idleText(); back.draw(TERMS); shown = -1; });

  const TINT = new THREE.Color("#ffffff");
  const faceMat = (map: THREE.Texture) => new THREE.MeshPhysicalMaterial({ color: TINT, map, bumpMap: map, bumpScale: 2.2, metalness: 0.3, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.2, specularIntensity: 0.5, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.22 });
  const edgeMat = new THREE.MeshPhysicalMaterial({ color: "#c9a95a", metalness: 1, roughness: 0.28 });
  const CW = 1.6, CH = CW * H / W, D = 0.045, R = 0.09;
  const shape = new THREE.Shape();
  shape.moveTo(-CW / 2 + R, -CH / 2); shape.lineTo(CW / 2 - R, -CH / 2); shape.quadraticCurveTo(CW / 2, -CH / 2, CW / 2, -CH / 2 + R);
  shape.lineTo(CW / 2, CH / 2 - R); shape.quadraticCurveTo(CW / 2, CH / 2, CW / 2 - R, CH / 2); shape.lineTo(-CW / 2 + R, CH / 2);
  shape.quadraticCurveTo(-CW / 2, CH / 2, -CW / 2, CH / 2 - R); shape.lineTo(-CW / 2, -CH / 2 + R); shape.quadraticCurveTo(-CW / 2, -CH / 2, -CW / 2 + R, -CH / 2);
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 4, curveSegments: 24 });
  bodyGeo.translate(0, 0, -D / 2);
  const faceGeo = new THREE.ShapeGeometry(shape, 24);
  { const p = faceGeo.attributes.position, uv = faceGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + CW / 2) / CW, (p.getY(i) + CH / 2) / CH); }
  const coin = new THREE.Group();
  coin.add(new THREE.Mesh(bodyGeo, edgeMat));
  const fz = D / 2 + 0.0125;
  const fMesh = new THREE.Mesh(faceGeo, faceMat(front.tex)); fMesh.position.z = fz; coin.add(fMesh);
  const bMesh = new THREE.Mesh(faceGeo, faceMat(back.tex)); bMesh.position.z = -fz; bMesh.rotation.y = Math.PI; coin.add(bMesh);
  scene.add(coin);
  const sc = document.createElement("canvas"); sc.width = sc.height = 256;
  { const g = sc.getContext("2d")!; const gr = g.createRadialGradient(128, 128, 8, 128, 128, 128); gr.addColorStop(0, "rgba(8,62,42,.42)"); gr.addColorStop(1, "rgba(8,62,42,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  scene.add(shadow);

  // ----- engrave: scroll writes the brief word by word, then the coin flips and the terms appear -----
  const engraveEl = root.querySelector<HTMLElement>("#l-engrave")!;
  const q = root.querySelector<HTMLElement>("#l-q")!;
  const chips = [...root.querySelectorAll<HTMLElement>("#l-chips .l-chip")];
  const bar = root.querySelector<HTMLElement>("#l-progBar")!;
  const label = root.querySelector<HTMLElement>("#l-progLabel")!;
  const words = BRIEF.split(" ");
  q.innerHTML = words.map((w) => `<span>${w}</span>`).join(" ");
  const wordEls = [...q.children] as HTMLElement[];
  const flip = { v: 0 };
  let shown = -1, pulse = 0;
  const engraveProgress = () => clamp((scrollY - engraveEl.offsetTop) / Math.max(1, engraveEl.offsetHeight - innerHeight));
  const updateEngrave = (e: number) => {
    const n = Math.round(win(e, 0.04, 0.5) * words.length);
    if (n !== shown) {
      shown = n; wordEls.forEach((w, i) => w.classList.toggle("on", i < n));
      front.draw(n ? words.slice(0, n).join(" ") : ""); if (n) pulse = 1;
    }
    flip.v = Math.PI * ease(win(e, 0.58, 0.78));
    chips.forEach((c, i) => { const v = win(e, 0.72 + i * 0.04, 0.8 + i * 0.04); c.style.opacity = String(v); c.style.transform = `translateY(${(1 - v) * 10}px)`; });
    bar.style.transform = `scaleX(${e})`;
    label.textContent = e < 0.52 ? "Reading your position" : e < 0.74 ? "Building the intent" : "Signed · enforced";
  };

  let mx = 0, my = 0;
  const onMove = (e: PointerEvent) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; };
  addEventListener("pointermove", onMove);
  const layout = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener("resize", layout); layout();
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    const travel = clamp(scrollY / engraveEl.offsetTop);
    const leave = clamp((scrollY - (engraveEl.offsetTop + engraveEl.offsetHeight - innerHeight)) / (innerHeight * 0.7));
    updateEngrave(engraveProgress());
    const k = ease(travel), out = ease(leave), wide = innerWidth > 900;
    const vw = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const homeX = wide ? vw * 0.215 : 0, homeY = wide ? 0 : 1.9;
    const x = homeX + Math.sin(k * Math.PI) * -0.55 + (wide ? k * vw * 0.025 : 0);
    const y = homeY + Math.sin(t * 0.7) * 0.12 - Math.sin(k * Math.PI) * 0.5 + out * 7;
    coin.position.set(x, y, 0);
    const s = (wide ? 3.05 : 1.75) * (1 + 0.025 * pulse); pulse *= 0.9; coin.scale.setScalar(s);
    const idleY = Math.sin(t * 0.35) * 0.35 + mx * 0.5;
    coin.rotation.set(-0.25 + my * 0.3 + Math.sin(t * 0.5) * 0.05 + Math.sin(k * Math.PI) * 0.6 + out * 2, idleY * (1 - k * 0.55) + k * Math.PI * 4 + flip.v + k * 0.42, Math.sin(k * Math.PI) * 0.25);
    shadow.position.set(x, y - s * 0.95, -1); (shadow.material as THREE.MeshBasicMaterial).opacity = (1 - out) * 0.9; shadow.scale.setScalar(1 - Math.sin(k * Math.PI) * 0.3);
    canvas.style.opacity = leave >= 1 ? "0" : "1";
    camera.position.x += (mx * 0.6 - camera.position.x) * 0.05; camera.position.y += (-my * 0.4 - camera.position.y) * 0.05; camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onMove); removeEventListener("resize", layout);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      front.tex.dispose(); back.tex.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
