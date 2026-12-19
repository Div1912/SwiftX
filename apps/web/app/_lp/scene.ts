// The hero object: a dark green metal SWITCH card, rendered with three.js. One coin travels from the hero to the pinned "engrave" section,
// the brief types itself onto its face as you scroll, it flips to show the terms engraved on the back, then it leaves.
// On load it drops in from above, tumbling and bouncing. On the way down the page it opens into its layers.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
/** A dropped thing: falls, hits, and hops a couple of times before it rests. */
const bounce = (x: number) => {
  const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
};
const DROP = 2.1, HIT = DROP / 2.75; // seconds; the first touch down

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
  // chip and glass: flush with the face at rest, apart from it while the card is open
  const paint2 = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d")!);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
  };
  const chipTex = paint2(120, 92, (g) => {
    g.fillStyle = "#e0c272"; rr(g, 0, 0, 120, 92, 16); g.fill(); g.lineWidth = 3; g.strokeStyle = "#7d6228"; rr(g, 1.5, 1.5, 117, 89, 15); g.stroke();
    g.beginPath(); g.moveTo(0, 46); g.lineTo(120, 46); g.moveTo(40, 0); g.lineTo(40, 92); g.moveTo(80, 0); g.lineTo(80, 92); g.stroke();
  });
  const chipMat = faceMat(chipTex); chipMat.transparent = true; chipMat.color.setScalar(1); chipMat.emissiveMap = chipTex;
  const chip = new THREE.Mesh(new THREE.PlaneGeometry((120 / W) * CW, (92 / H) * CH), chipMat);
  chip.position.set((132 / W - 0.5) * CW, (0.5 - 274 / H) * CH, fz + 0.004); coin.add(chip);
  const glassMat = new THREE.MeshBasicMaterial({ color: "#2f8f68", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const rimMat = new THREE.LineBasicMaterial({ color: "#b8943f", transparent: true, opacity: 0, toneMapped: false });
  const glass = new THREE.Group();
  glass.add(new THREE.Mesh(faceGeo, glassMat), new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shape.getPoints(24)), rimMat));
  coin.add(glass);

  // coins that swirl round the card while it travels, and as it lands
  const tokenTex = paint2(128, 128, (g) => {
    g.fillStyle = "#d8b863"; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill(); g.lineWidth = 8; g.strokeStyle = "#8d6e26"; g.beginPath(); g.arc(64, 64, 50, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#10382a"; g.font = "800 68px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("$", 64, 68);
  });
  const tokenGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.018, 32); tokenGeo.rotateX(Math.PI / 2);
  const tokenFace = new THREE.MeshBasicMaterial({ map: tokenTex, toneMapped: false });
  const orbit = new THREE.Group(); scene.add(orbit);
  const tokens = Array.from({ length: 14 }, () => { const m = new THREE.Mesh(tokenGeo, [new THREE.MeshBasicMaterial({ color: "#a8863a", toneMapped: false }), tokenFace, tokenFace]); orbit.add(m); return m; });

  // the landing: chips of gold and green, and a ring on the floor
  const SPARKS = 160;
  const sPos = new Float32Array(SPARKS * 3), sVel = new Float32Array(SPARKS * 3), sCol = new Float32Array(SPARKS * 3);
  const tones = [new THREE.Color("#c9a44c"), new THREE.Color("#1f8a62"), new THREE.Color("#0d5a40")];
  for (let i = 0; i < SPARKS; i++) {
    const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 4;
    sVel.set([Math.cos(a) * v, Math.random() * 3.6, Math.sin(a) * v * 0.6], i * 3);
    const c = tones[i % 3]; sCol.set([c.r, c.g, c.b], i * 3);
  }
  const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3)); sparkGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
  const dot = paint2(64, 64, (g) => { g.fillStyle = "#fff"; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill(); });
  const sparkMat = new THREE.PointsMaterial({ size: 0.11, map: dot, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat); sparks.frustumCulled = false; sparks.visible = false; scene.add(sparks);
  const ringMat = new THREE.MeshBasicMaterial({ color: "#1f7a58", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 96), ringMat); ring.visible = false; scene.add(ring);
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
  // the drop plays only for someone who lands at the top of the page and has not asked for less motion
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches || scrollY > 40;
  let born = -1;
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    if (born < 0) born = t + 0.25;
    const T = still ? 99 : Math.max(0, t - born);
    const travel = clamp(scrollY / engraveEl.offsetTop);
    const leave = clamp((scrollY - (engraveEl.offsetTop + engraveEl.offsetHeight - innerHeight)) / (innerHeight * 0.7));
    updateEngrave(engraveProgress());
    const k = ease(travel), out = ease(leave), wide = innerWidth > 900;
    const vw = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const homeX = wide ? vw * 0.215 : 0, homeY = wide ? 0 : 1.9;
    const x = homeX + Math.sin(k * Math.PI) * -0.55 + (wide ? k * vw * 0.025 : 0);
    const y = homeY + Math.sin(t * 0.7) * 0.12 - Math.sin(k * Math.PI) * 0.5 + out * 7;
    // the drop: height follows a bounce, the tumble winds down just after the first hit
    const high = (1 - bounce(clamp(T / DROP))) * (T > HIT ? 3.6 : 8.5) * (1 - k); // a heavy card: small hops
    const tumble = Math.pow(1 - clamp(T / (HIT * 1.9)), 3) * (1 - k);
    const thud = T > HIT && T < HIT + 0.6 ? Math.exp(-(T - HIT) * 9) * Math.sin((T - HIT) * 38) : 0;
    coin.position.set(x, y + high, 0);
    const s = (wide ? Math.min(3.05, (vw * 0.39) / CW) : 1.75) * (1 + 0.025 * pulse); /* narrower windows: a smaller card, clear of the words */ pulse *= 0.9; coin.scale.set(s * (1 + thud * 0.07), s * (1 - thud * 0.1), s);
    const idleY = Math.sin(t * 0.35) * 0.35 + mx * 0.5;
    coin.rotation.set(-0.25 + my * 0.3 + Math.sin(t * 0.5) * 0.05 + Math.sin(k * Math.PI) * 0.6 + out * 2 + tumble * Math.PI * 4, idleY * (1 - k * 0.55) + k * Math.PI * 4 + flip.v + k * 0.42 - tumble * Math.PI * 4, Math.sin(k * Math.PI) * 0.25 + tumble * 1.3);
    coin.visible = T > 0;

    // open into layers on the way down the page, close again on arrival
    const open = Math.pow(Math.max(0, Math.sin(k * Math.PI)), 1.2);
    fMesh.position.z = fz + open * 0.17; bMesh.position.z = -fz - open * 0.24; chip.position.z = fz + 0.004 + open * 0.36;
    glass.position.z = fz + 0.008 + open * 0.55; glass.visible = open > 0.02; glassMat.opacity = open * 0.12; rimMat.opacity = open;

    // coins swirl round it while it travels, and for a moment as it lands
    const swirl = Math.max(open, T > HIT ? Math.sin(Math.PI * win(T, HIT, HIT + 1.7)) * (1 - k) : 0);
    orbit.visible = swirl > 0.01; orbit.position.set(x, y + high, 0); orbit.rotation.set(0.42, 0, -0.22);
    tokens.forEach((m, i) => {
      const a = (i / tokens.length) * Math.PI * 2 + t * 0.9 + k * 7, r = s * (0.7 + 0.42 * swirl);
      m.position.set(Math.cos(a) * r, Math.sin(a * 3) * 0.12, Math.sin(a) * r * 0.75);
      m.rotation.set(t * 2 + i, t * 3 + i * 0.7, 0); m.scale.setScalar(s * swirl * (0.7 + (i % 3) * 0.2));
    });

    const floor = homeY - s * 0.62, since = T - HIT;
    sparks.visible = !still && since > 0 && since < 1.3 && k < 0.5;
    if (sparks.visible) {
      for (let i = 0; i < SPARKS; i++) sPos.set([homeX + sVel[i * 3] * since, floor + sVel[i * 3 + 1] * since - 4.2 * since * since, sVel[i * 3 + 2] * since], i * 3);
      sparkGeo.attributes.position.needsUpdate = true; sparkMat.opacity = 1 - since / 1.3;
    }
    ring.visible = !still && since > 0 && since < 0.9 && k < 0.5;
    if (ring.visible) { const u = since / 0.9, grow = 0.5 + (1 - Math.pow(1 - u, 3)) * s * 1.35; ring.position.set(homeX, floor - 0.25, -0.5); ring.scale.set(grow, grow * 0.22, 1); ringMat.opacity = (1 - u) * 0.6; }

    const near = 1 - clamp(high / 8); // the shadow gathers as the card comes down
    shadow.position.set(x, y - s * 0.95, -1); (shadow.material as THREE.MeshBasicMaterial).opacity = (1 - out) * (wide ? 0.9 : 0.35) * near; shadow.scale.setScalar((1 - Math.sin(k * Math.PI) * 0.3) * (0.4 + near * 0.6));
    canvas.style.opacity = leave >= 1 ? "0" : "1";
    camera.position.x += (mx * 0.6 - camera.position.x) * 0.05; camera.position.y += (-my * 0.4 - camera.position.y) * 0.05; camera.lookAt(0, thud * 0.16, 0);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onMove); removeEventListener("resize", layout);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      [front.tex, back.tex, chipTex, tokenTex, dot].forEach((x) => x.dispose()); pmrem.dispose(); renderer.dispose();
    },
  };
}
