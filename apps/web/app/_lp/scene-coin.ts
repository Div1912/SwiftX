// The hero object: a lavender-metal coin, rendered with three.js. One coin travels from the hero to the pinned "engrave" section,
// the brief types itself onto its face as you scroll, it flips to show the terms engraved on the back, then it leaves.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (x: number, a: number, b: number) => clamp((x - a) / (b - a));

export const BRIEF = "Move my whole XLM-backed USDC loan from Pool A to Pool B, repay nothing upfront, and revert if a single check fails.";
const IDLE = " SWITCH · ONE TRANSACTION · ATOMIC MIGRATION · BLEND V2 · ";
const TERMS = ["REPAY 100.10 USDC", "MOVE 3000 XLM", "HEALTH ≥ 1.10", "LEFT BEHIND 0"];

/** Rosette made of rotated ellipses, plus a ring of fine ticks: our own guilloche, not a copy of any other. */
function rosette(g: CanvasRenderingContext2D, C: number) {
  g.lineWidth = 1.4;
  for (let k = 0; k < 60; k++) {
    g.save(); g.translate(C, C); g.rotate((k * Math.PI) / 60);
    g.beginPath(); g.ellipse(0, 0, 292, 96 + (k % 3) * 8, 0, 0, Math.PI * 2);
    g.strokeStyle = `rgba(92, 88, 112, ${0.2 + 0.14 * (k % 2)})`; g.stroke(); g.restore();
  }
  for (let k = 0; k < 24; k++) {
    g.save(); g.translate(C, C); g.rotate((k * Math.PI) / 12);
    g.beginPath(); g.ellipse(0, 0, 150, 52, 0, 0, Math.PI * 2); g.strokeStyle = "rgba(70, 68, 88, 0.3)"; g.stroke(); g.restore();
  }
  for (let k = 0; k < 180; k++) {
    const a = (k / 180) * Math.PI * 2, r0 = 452, r1 = k % 5 === 0 ? 474 : 464;
    g.beginPath(); g.moveTo(C + r0 * Math.cos(a), C + r0 * Math.sin(a)); g.lineTo(C + r1 * Math.cos(a), C + r1 * Math.sin(a));
    g.lineWidth = k % 5 === 0 ? 3 : 1.6; g.strokeStyle = "#8a8a96"; g.stroke();
  }
}

function ringText(g: CanvasRenderingContext2D, C: number, R: number, text: string, maxSize: number, fam: string) {
  let size = maxSize;
  const set = () => (g.font = `600 ${size}px ${fam}`);
  set();
  const width = () => [...text].reduce((w, ch) => w + g.measureText(ch).width + size * 0.18, 0);
  const avail = 2 * Math.PI * R * 0.97;
  let w = width();
  if (w > avail) { size = Math.max(22, (size * avail) / w); set(); w = width(); }
  while (w > avail && text.length > 4) { text = text.slice(0, -2) + "…"; w = width(); }
  let a = -Math.PI / 2 - w / R / 2;
  g.textAlign = "center"; g.textBaseline = "middle";
  for (const ch of text) {
    const cw = g.measureText(ch).width + size * 0.18;
    a += cw / 2 / R;
    g.save(); g.translate(C + R * Math.cos(a), C + R * Math.sin(a)); g.rotate(a + Math.PI / 2); g.fillText(ch, 0, 0); g.restore();
    a += cw / 2 / R;
  }
}

/** The SWITCH mark: two arrows passing each other. */
function mark(g: CanvasRenderingContext2D, C: number, color: string) {
  g.save(); g.translate(C, C); g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 16; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(-58, -22); g.lineTo(46, -22); g.stroke();
  g.beginPath(); g.moveTo(46, -52); g.lineTo(78, -22); g.lineTo(46, 8); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(58, 26); g.lineTo(-46, 26); g.stroke();
  g.beginPath(); g.moveTo(-46, -4); g.lineTo(-78, 26); g.lineTo(-46, 56); g.closePath(); g.fill();
  g.restore();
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
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100); camera.position.set(0, 0, 16);
  scene.add(new THREE.HemisphereLight(0xf5f5f7, 0xb8bac6, 0.56));
  const key = new THREE.DirectionalLight(0xffffff, 2.35); key.position.set(-9, 7, 3.5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xe4e6f0, 1.45); rim.position.set(6, -2, -4); scene.add(rim);

  const S = 1024, C = S / 2;
  const face = (drawCenter: (g: CanvasRenderingContext2D, arg: never) => void) => {
    const c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c); tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace; tex.center.set(0.5, 0.5); tex.rotation = Math.PI / 2;
    const draw = (arg?: unknown) => {
      g.fillStyle = "#d9d6e6"; g.fillRect(0, 0, S, S); rosette(g, C);
      g.beginPath(); g.arc(C, C, 486, 0, 6.3); g.lineWidth = 30; g.strokeStyle = "#f6f6f8"; g.stroke();
      g.beginPath(); g.arc(C, C, 440, 0, 6.3); g.lineWidth = 2.5; g.strokeStyle = "#8a8a92"; g.stroke();
      g.beginPath(); g.arc(C, C, 338, 0, 6.3); g.lineWidth = 2; g.strokeStyle = "#8a8a92"; g.stroke();
      (drawCenter as (g: CanvasRenderingContext2D, a: unknown) => void)(g, arg);
      tex.needsUpdate = true;
    };
    return { tex, draw };
  };
  const front = face((g, txt: string) => {
    g.fillStyle = "#fbfaff"; ringText(g, C, 390, txt.toUpperCase(), 40, fam);
    g.beginPath(); g.arc(C, C, 150, 0, 6.3); g.fillStyle = "#f2f2f5"; g.fill(); g.lineWidth = 3; g.strokeStyle = "#8a8a92"; g.stroke();
    mark(g, C, "#5d5874");
  });
  const back = face((g, lines: string[]) => {
    g.beginPath(); g.arc(C, C, 330, 0, 6.3); g.fillStyle = "rgba(244,244,247,.94)"; g.fill(); g.lineWidth = 2.5; g.strokeStyle = "#8a8a92"; g.stroke();
    g.fillStyle = "#55555e"; ringText(g, C, 390, " SIGNED ONCE · CHECKED ON CHAIN · ALL OR NOTHING · ", 34, fam);
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#4a4a54";
    g.font = `500 28px ${monoFam}`; g.fillText("YOUR MOVE", C, C - 170);
    g.font = `600 48px ${fam}`; lines.forEach((l, i) => g.fillText(l, C, C - 82 + i * 76));
  });
  const idleText = () => front.draw(IDLE.trim());
  idleText(); back.draw(TERMS);
  // text on the faces uses the web font: redraw once it has loaded
  document.fonts?.ready.then(() => { idleText(); back.draw(TERMS); shown = -1; });

  const edgeC = document.createElement("canvas"); edgeC.width = 1024; edgeC.height = 32;
  { const g = edgeC.getContext("2d")!; for (let x = 0; x < 1024; x += 8) { g.fillStyle = "#fff"; g.fillRect(x, 0, 4, 32); g.fillStyle = "#666"; g.fillRect(x + 4, 0, 4, 32); } }
  const edgeT = new THREE.CanvasTexture(edgeC); edgeT.wrapS = THREE.RepeatWrapping; edgeT.repeat.set(3, 1);
  const TINT = new THREE.Color("#D8DAE3");
  const faceMat = (map: THREE.Texture) => new THREE.MeshPhysicalMaterial({ color: TINT, map, bumpMap: map, bumpScale: 2.6, metalness: 1, roughness: 0.3, envMapIntensity: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.2, iridescence: 0.3, iridescenceIOR: 1.4 });
  const edgeMat = new THREE.MeshPhysicalMaterial({ color: TINT, metalness: 1, roughness: 0.3, bumpMap: edgeT, bumpScale: 1.5 });
  const coin = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.16, 128, 1), [edgeMat, faceMat(front.tex), faceMat(back.tex)]);
  body.rotation.x = Math.PI / 2; coin.add(body);
  for (const z of [0.08, -0.08]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.985, 0.028, 12, 128), edgeMat); r.position.z = z; coin.add(r); }
  scene.add(coin);
  const sc = document.createElement("canvas"); sc.width = sc.height = 256;
  { const g = sc.getContext("2d")!; const gr = g.createRadialGradient(128, 128, 8, 128, 128, 128); gr.addColorStop(0, "rgba(50,38,120,.42)"); gr.addColorStop(1, "rgba(50,38,120,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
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
      front.draw(" " + (n ? words.slice(0, n).join(" ") + " · " : IDLE.trim())); if (n) pulse = 1;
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
    const homeX = wide ? vw * 0.2 : 0, homeY = wide ? 0 : 1.9;
    const x = homeX + Math.sin(k * Math.PI) * -0.6 + (wide ? k * vw * 0.035 : 0);
    const y = homeY + Math.sin(t * 0.7) * 0.12 - Math.sin(k * Math.PI) * 0.5 + out * 7;
    coin.position.set(x, y, 0);
    const s = (wide ? 2.35 : 1.6) * (1 + 0.025 * pulse); pulse *= 0.9; coin.scale.setScalar(s);
    const idleY = Math.sin(t * 0.35) * 0.35 + mx * 0.5;
    coin.rotation.set(-0.25 + my * 0.3 + Math.sin(t * 0.5) * 0.05 + Math.sin(k * Math.PI) * 0.6 + out * 2, idleY * (1 - k * 0.55) + k * Math.PI * 4 + flip.v + k * 0.42, Math.sin(k * Math.PI) * 0.25);
    shadow.position.set(x, y - s * 1.35, -1); (shadow.material as THREE.MeshBasicMaterial).opacity = (1 - out) * 0.9; shadow.scale.setScalar(1 - Math.sin(k * Math.PI) * 0.3);
    canvas.style.opacity = leave >= 1 ? "0" : "1";
    camera.position.x += (mx * 0.6 - camera.position.x) * 0.05; camera.position.y += (-my * 0.4 - camera.position.y) * 0.05; camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onMove); removeEventListener("resize", layout);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      front.tex.dispose(); back.tex.dispose(); edgeT.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
