// The shared credit story, shot like a product film and driven by scroll progress p (0..1):
// grant: the card is slid across a slate table. spend: it taps a card machine and a receipt prints.
// limit: the next tap is declined. revoke: a pair of scissors cuts the card in two.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { smooth, win } from "./shared-state";

const lerp = THREE.MathUtils.lerp;
const out = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Small deterministic noise, so the table and paper look the same on every visit. */
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const CW = 3.4, CH = 2.144, CT = 0.05, CR = 0.14, CUT = 0.3; // card size, and where the scissors cross it
export interface SharedScene { set: (p: number) => void; dispose: () => void }

export function initShared(host: HTMLElement, canvas: HTMLCanvasElement, fonts: { sans: string; mono: string }, still = false): SharedScene | null {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }); }
  catch { return null; } // no WebGL: the words and the on-chain links are still there
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#141413");
  scene.fog = new THREE.Fog("#141413", 17, 34);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 100);

  // ----- light: a low sun through window blinds, and a cool fill -----
  scene.add(new THREE.HemisphereLight(0xdfe7ff, 0x3a2e22, 1.05));
  const sun = new THREE.DirectionalLight(0xffe4bd, 2.1);
  sun.position.set(-6, 9, -2.5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 9; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 }); sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  const blinds = new THREE.Group();
  blinds.position.copy(sun.position).multiplyScalar(0.62); blinds.lookAt(sun.position);
  const slats = new THREE.Group(); slats.rotation.z = 0.6; blinds.add(slats);
  const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  for (let i = -4; i <= 4; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(24, 0.3, 0.04), unseen); m.position.y = i * 2.9; m.castShadow = true; slats.add(m); }
  scene.add(blinds);

  // ----- painted textures -----
  const textures: THREE.Texture[] = [];
  const paint = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c); if (color) tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; textures.push(tex);
    draw(g);
    return { g, tex };
  };
  const slate = paint(1024, 1024, (g) => {
    g.fillStyle = "#343532"; g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 90; i++) { const x = hash(i) * 1024, y = hash(i + 100) * 1024, r = 60 + hash(i + 200) * 190; const b = g.createRadialGradient(x, y, 0, x, y, r); const v = hash(i + 300) > 0.5 ? "255,250,240" : "0,0,0"; b.addColorStop(0, `rgba(${v},0.07)`); b.addColorStop(1, `rgba(${v},0)`); g.fillStyle = b; for (const dx of [-1024, 0, 1024]) for (const dy of [-1024, 0, 1024]) { g.save(); g.translate(dx, dy); g.fillRect(x - r, y - r, r * 2, r * 2); g.restore(); } }
    for (let i = 0; i < 26000; i++) { const v = hash(i + 400) > 0.55 ? "235,230,220" : "8,8,8"; g.fillStyle = `rgba(${v},${0.08 + hash(i + 401) * 0.22})`; const r = 0.6 + Math.pow(hash(i + 402), 4) * 2.4; g.fillRect(hash(i + 403) * 1024, hash(i + 404) * 1024, r, r); }
    g.strokeStyle = "rgba(225,215,200,0.09)"; g.lineWidth = 1.2;
    for (let i = 0; i < 7; i++) { let x = hash(i + 500) * 1024, y = hash(i + 501) * 1024; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 24; k++) { x += 14 + hash(i * 31 + k) * 16; y += (hash(i * 57 + k) - 0.5) * 30; g.lineTo(x, y); } g.stroke(); }
  }).tex;
  slate.wrapS = slate.wrapT = THREE.RepeatWrapping; slate.repeat.set(3, 3);
  const table = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), new THREE.MeshStandardMaterial({ map: slate, bumpMap: slate, bumpScale: 0.6, roughness: 0.78, metalness: 0.05 }));
  table.rotation.x = -Math.PI / 2; table.receiveShadow = true; scene.add(table);

  // ----- the card: brushed green metal, printed and embossed -----
  const brushed = paint(512, 512, (g) => { g.fillStyle = "#808080"; g.fillRect(0, 0, 512, 512); for (let i = 0; i < 3200; i++) { const v = Math.floor(70 + hash(i + 9) * 130); g.fillStyle = `rgba(${v},${v},${v},0.5)`; g.fillRect(hash(i + 10) * 560 - 48, hash(i + 11) * 512, 20 + hash(i + 12) * 150, 1); } }, false).tex;
  const W = 1024, H = 646;
  const faceCanvas = paint(W, H, () => {}), bumpCanvas = paint(W, H, () => {}, false);
  const drawCard = () => {
    const g = faceCanvas.g, b = bumpCanvas.g;
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#0c3a2a"); bg.addColorStop(0.55, "#125039"); bg.addColorStop(1, "#08281d");
    g.fillStyle = bg; g.fillRect(0, 0, W, H); b.fillStyle = "#000"; b.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(222,196,126,0.16)"; g.lineWidth = 2;
    for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(W * 1.04, H * -0.1, 150 + i * 34, 0, Math.PI * 2); g.stroke(); }
    const word = (t: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left", raise = false) => {
      g.textAlign = b.textAlign = align; g.font = b.font = font;
      if (raise) { g.fillStyle = "rgba(0,0,0,0.55)"; g.fillText(t, x + 2, y + 3); b.fillStyle = "#fff"; b.fillText(t, x, y); }
      g.fillStyle = color; g.fillText(t, x, y);
    };
    word("SWITCH", 66, 108, `700 52px ${fonts.sans}`, "#e8d7a2");
    word("SHARED CREDIT", W - 66, 104, `500 26px ${fonts.mono}`, "#d5e6dc", "right");
    word("5000  0050  2400  3584", 66, 424, `600 62px ${fonts.mono}`, "#e9ecea", "left", true);
    [["DELEGATE", "GD7N…3SYJ", 66], ["LIMIT", "50 USDC", 450], ["VALID", "24 HOURS", 730]].forEach(([label, value, x]) => {
      word(label as string, x as number, 500, `600 24px ${fonts.mono}`, "#9cc7b2"); word(value as string, x as number, 552, `700 40px ${fonts.mono}`, "#f4f6f5");
    });
    g.strokeStyle = "#e9ecea"; g.lineWidth = 7; g.lineCap = "round";
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(250, 250, 18 + i * 18, -0.7, 0.7); g.stroke(); }
    faceCanvas.tex.needsUpdate = bumpCanvas.tex.needsUpdate = true;
  };
  drawCard();
  const backTex = paint(W, H, (g) => { g.fillStyle = "#0c3426"; g.fillRect(0, 0, W, H); g.fillStyle = "#070908"; g.fillRect(0, 70, W, 130); g.fillStyle = "#d9d6cc"; g.fillRect(66, 250, 640, 84); }).tex;

  const faceMat = new THREE.MeshPhysicalMaterial({ map: faceCanvas.tex, bumpMap: bumpCanvas.tex, bumpScale: 1.4, roughnessMap: brushed, roughness: 0.62, metalness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.25 });
  const backMat = new THREE.MeshPhysicalMaterial({ map: backTex, roughness: 0.45, metalness: 0.4 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: "#b59a5c", metalness: 1, roughness: 0.34 });

  // the outline, split down the cut line: flush it is one card, after the cut it is two
  const outline = new THREE.Shape(), x0 = -CW / 2, y0 = -CH / 2;
  outline.moveTo(x0 + CR, y0); outline.lineTo(-x0 - CR, y0); outline.quadraticCurveTo(-x0, y0, -x0, y0 + CR); outline.lineTo(-x0, -y0 - CR);
  outline.quadraticCurveTo(-x0, -y0, -x0 - CR, -y0); outline.lineTo(x0 + CR, -y0); outline.quadraticCurveTo(x0, -y0, x0, -y0 - CR);
  outline.lineTo(x0, y0 + CR); outline.quadraticCurveTo(x0, y0, x0 + CR, y0);
  const ring = outline.getPoints(10);
  const cutAt = (y: number) => CUT + (y / CH) * 0.14;
  const half = (side: 1 | -1) => {
    const inside = (p: THREE.Vector2) => (p.x - cutAt(p.y)) * side >= 0;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if (inside(a)) pts.push(a.clone());
      if (inside(a) !== inside(b)) { const fa = a.x - cutAt(a.y), fb = b.x - cutAt(b.y); pts.push(a.clone().lerp(b, fa / (fa - fb))); }
    }
    return new THREE.Shape(pts);
  };
  const SIZE = 0.82; // a real card next to a real machine
  const noCap = new THREE.MeshBasicMaterial({ visible: false });
  const card = new THREE.Group(); card.scale.setScalar(SIZE); scene.add(card);
  const halves = ([-1, 1] as const).map((side) => {
    const s = half(side), g = new THREE.Group();
    const body = new THREE.ExtrudeGeometry(s, { depth: CT, bevelEnabled: false }); body.translate(0, 0, -CT / 2);
    const top = new THREE.ShapeGeometry(s);
    const p = top.attributes.position, uv = top.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - x0) / CW, (p.getY(i) - y0) / CH);
    const meshes = [new THREE.Mesh(body, [noCap, edgeMat]), new THREE.Mesh(top, faceMat), new THREE.Mesh(top, backMat)]; // gold on the sides only: a gold cap under the face would flicker through it
    meshes[1].position.z = CT / 2 + 0.001; meshes[2].position.z = -CT / 2 - 0.001; meshes[2].rotation.y = Math.PI;
    meshes.forEach((m) => { m.castShadow = m.receiveShadow = true; g.add(m); });
    g.rotation.x = -Math.PI / 2; // lying on the table, top edge away from us
    card.add(g);
    return g;
  });
  const chipTex = paint(256, 200, (g) => {
    const gr = g.createLinearGradient(0, 0, 256, 200); gr.addColorStop(0, "#f4e3a8"); gr.addColorStop(0.5, "#c8a24c"); gr.addColorStop(1, "#efd990");
    g.fillStyle = gr; g.fillRect(0, 0, 256, 200); g.strokeStyle = "rgba(92,66,12,0.75)"; g.lineWidth = 4;
    g.beginPath(); g.roundRect(78, 56, 100, 88, 22); g.moveTo(0, 66); g.lineTo(78, 80); g.moveTo(0, 134); g.lineTo(78, 120); g.moveTo(256, 66); g.lineTo(178, 80); g.moveTo(256, 134); g.lineTo(178, 120); g.moveTo(128, 0); g.lineTo(128, 56); g.moveTo(128, 144); g.lineTo(128, 200); g.stroke();
  }).tex;
  const gold = new THREE.MeshStandardMaterial({ map: chipTex, metalness: 1, roughness: 0.3 });
  const chip = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.024, 0.36, 3, 0.012), gold);
  chip.position.set(x0 + 0.46, CT / 2 + 0.012, -0.2); chip.castShadow = true; halves[0].parent!.add(chip);

  // ----- the card machine -----
  const terminal = new THREE.Group(); scene.add(terminal);
  const solid = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, into: THREE.Object3D = terminal) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; into.add(m); return m; };
  const plastic = new THREE.MeshPhysicalMaterial({ color: "#d9d6cf", roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const rubber = new THREE.MeshStandardMaterial({ color: "#1b1c1d", roughness: 0.62 });
  const keyMat = new THREE.MeshStandardMaterial({ color: "#35373a", roughness: 0.5 });
  solid(new RoundedBoxGeometry(2.14, 0.4, 3.45, 6, 0.17), plastic, 0, 0.2, 0);
  solid(new RoundedBoxGeometry(1.86, 0.04, 2.02, 4, 0.02), rubber, 0, 0.4, -0.5);
  const screen = paint(480, 540, () => {});
  const lcd = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 1.89), new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false, fog: false }));
  lcd.rotation.x = -Math.PI / 2; lcd.position.set(0, 0.422, -0.5); terminal.add(lcd);
  const glassSheen = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 1.89), new THREE.MeshPhysicalMaterial({ color: "#000000", roughness: 0.08, metalness: 0, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }));
  glassSheen.rotation.x = -Math.PI / 2; glassSheen.position.set(0, 0.424, -0.5); terminal.add(glassSheen);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) solid(new RoundedBoxGeometry(0.44, 0.09, 0.2, 3, 0.04), keyMat, (c - 1) * 0.55, 0.42, 0.74 + r * 0.29);
  ["#b9413c", "#c79a3a", "#3f8f5f"].forEach((color, i) => solid(new RoundedBoxGeometry(0.44, 0.09, 0.16, 3, 0.035), new THREE.MeshStandardMaterial({ color, roughness: 0.45 }), (i - 1) * 0.55, 0.42, 1.6));
  solid(new RoundedBoxGeometry(1.45, 0.06, 0.1, 2, 0.02), rubber, 0, 0.4, -1.63); // printer slot
  const ledMat = new THREE.MeshStandardMaterial({ color: "#222", emissive: "#000000", roughness: 0.3 });
  solid(new THREE.SphereGeometry(0.05, 16, 12), ledMat, 0.82, 0.41, 0.58);
  const TERM = new THREE.Vector3(1.85, 0, -0.05), TERM_YAW = -0.12;
  terminal.position.copy(TERM); terminal.rotation.y = TERM_YAW;

  let shownScreen = "";
  const drawScreen = (state: "idle" | "ask20" | "ok" | "ask40" | "no" | "dead") => {
    if (state === shownScreen) return;
    shownScreen = state;
    const g = screen.g, bg = state === "ok" ? "#0f3d2a" : state === "no" || state === "dead" ? "#47161a" : "#10161c";
    g.fillStyle = bg; g.fillRect(0, 0, 480, 540); g.textAlign = "center"; g.textBaseline = "alphabetic";
    const t = (s: string, y: number, size: number, color = "#f2f4f3", weight = 600, mono = false) => { g.fillStyle = color; g.font = `${weight} ${size}px ${mono ? fonts.mono : fonts.sans}`; g.fillText(s, 240, y); };
    t("SWITCH PAY", 58, 24, "#8b9a94", 500, true);
    const mark = (color: string, draw: () => void) => { g.strokeStyle = color; g.lineWidth = 14; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); g.arc(240, 190, 78, 0, Math.PI * 2); g.stroke(); g.beginPath(); draw(); g.stroke(); };
    if (state === "ok") { mark("#6fe0a4", () => { g.moveTo(204, 192); g.lineTo(230, 220); g.lineTo(280, 164); }); t("Approved", 348, 54); t("20.00 USDC", 420, 44); t("30.00 left of 50", 478, 26, "#a9d7bf", 500); }
    else if (state === "no") { mark("#ff8b86", () => { g.moveTo(208, 158); g.lineTo(272, 222); g.moveTo(272, 158); g.lineTo(208, 222); }); t("Declined", 348, 54); t("40.00 USDC", 420, 44); t("Only 30.00 left", 478, 26, "#f0b7b4", 500); }
    else if (state === "dead") { mark("#ff8b86", () => { g.moveTo(186, 244); g.lineTo(294, 136); }); t("Card revoked", 348, 50); t("Nothing can be spent", 420, 30, "#f0b7b4", 500); }
    else if (state === "idle") { t("Ready", 280, 56); t("Testnet USDC", 340, 28, "#8b9a94", 500); }
    else { t(state === "ask20" ? "20.00" : "40.00", 250, 112, "#ffffff", 700); t("USDC", 302, 30, "#8b9a94", 500); t("Tap card", 420, 40); g.strokeStyle = "#8b9a94"; g.lineWidth = 5; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(220, 472, 12 + i * 14, -0.75, 0.75); g.stroke(); } }
    screen.tex.needsUpdate = true;
  };

  // ----- receipts: thermal paper that leaves the slot, curls down onto the table -----
  const PW = 1.34, PL = 2.0, SEG = 40;
  const receiptTex = (title: string, amount: string, note: string, hashText: string, color: string) => paint(402, 600, (g) => {
    g.fillStyle = "#f3f0e8"; g.fillRect(0, 0, 402, 600);
    for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(90,80,60,${hash(i + 700) * 0.09})`; g.fillRect(hash(i + 701) * 402, hash(i + 702) * 600, 2, 2); }
    g.textAlign = "center"; g.fillStyle = "#23221f";
    const t = (s: string, y: number, size: number, weight = 500) => { g.font = `${weight} ${size}px ${fonts.mono}`; g.fillText(s, 201, y); };
    const rule = (y: number) => { g.fillRect(30, y, 342, 2); };
    t("SWITCH PAY", 62, 34, 700); t("STELLAR TESTNET", 96, 19); rule(122);
    g.fillStyle = color; t(title, 188, 46, 700); g.fillStyle = "#23221f"; t(amount, 262, 50, 700); t(note, 306, 21); rule(338);
    t("DELEGATE  GD7N…3SYJ", 386, 20); t("LIMIT  50.00 USDC", 420, 20); t("TX  " + hashText, 454, 20); rule(486);
    for (let x = 60, i = 0; x < 342; i++) { const w = 2 + Math.floor(hash(i + 800) * 3) * 2; g.fillRect(x, 512, w, 52); x += w + 3; }
  }).tex;
  const receipt = (tex: THREE.Texture) => {
    const geo = new THREE.PlaneGeometry(PW, 1, 1, SEG);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, side: THREE.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; scene.add(mesh);
    return mesh;
  };
  let paid = receipt(receiptTex("APPROVED", "20.00 USDC", "30.00 LEFT OF 50", "a2003add…", "#1d6b46"));
  let refused = receipt(receiptTex("DECLINED", "40.00 USDC", "OVER THE LIMIT (#4)", "cbb136af…", "#a32a2a"));
  const slot = new THREE.Vector3(0, 0.43, -1.64).applyAxisAngle(THREE.Object3D.DEFAULT_UP, TERM_YAW).add(TERM);
  /** Lay a receipt: `out_` of it has printed, `torn` (0..1) has moved it off to its resting place. */
  const feed = (mesh: THREE.Mesh, printed: number, torn: number, rest: THREE.Vector3, restYaw: number) => {
    mesh.visible = printed > 0.01;
    if (!mesh.visible) return;
    const len = printed * PL, pos = mesh.geometry.attributes.position, uv = mesh.geometry.attributes.uv;
    const at = slot.clone().lerp(rest, torn), yaw = lerp(TERM_YAW, restYaw, torn), c = Math.cos(yaw), s = Math.sin(yaw);
    for (let j = 0; j <= SEG; j++) {
      const v = 1 - j / SEG, d = v * len; // v = 1 at the leading edge
      const hang = Math.max(0.012, slot.y - d * d * 0.75) + Math.sin(d * 4) * 0.012 * (d / PL);
      const y = lerp(hang, 0.012 + Math.sin(v * 5) * 0.006, torn) + Math.sin(torn * Math.PI) * 0.7;
      for (let i = 0; i < 2; i++) {
        const k = j * 2 + i, x = (i - 0.5) * PW;
        pos.setXYZ(k, at.x + x * c - d * s, y, at.z - x * s - d * c);
        uv.setXY(k, i, 1 - printed + v * printed); // the top of the receipt comes out first
      }
    }
    pos.needsUpdate = true; uv.needsUpdate = true; mesh.geometry.computeVertexNormals();
  };

  // ----- scissors -----
  const scissors = new THREE.Group(); scene.add(scissors);
  const steel = new THREE.MeshStandardMaterial({ color: "#cfd2d4", metalness: 1, roughness: 0.22 });
  const grip = new THREE.MeshPhysicalMaterial({ color: "#1a1b1d", roughness: 0.35, clearcoat: 0.6 });
  const blade = (side: 1 | -1) => {
    const g = new THREE.Group(), s = new THREE.Shape();
    // drawn pointing away (+y); the straight edge is the cutting edge
    s.moveTo(0, 2.35); s.quadraticCurveTo(side * 0.1, 1.9, side * 0.24, 0.3); s.lineTo(side * 0.17, -0.12); s.lineTo(-side * 0.14, -0.72); s.lineTo(-side * 0.34, -0.66); s.lineTo(-side * 0.02, 0.05); s.lineTo(0, 0.4); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.045, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.016, bevelSegments: 2 }); geo.rotateX(-Math.PI / 2);
    solid(geo, steel, 0, side > 0 ? 0 : 0.05, 0, g);
    const loop = new THREE.TorusGeometry(0.34, 0.095, 16, 48); loop.scale(1, 1.3, 1); loop.rotateX(-Math.PI / 2);
    const h = solid(loop, grip, -side * 0.46, 0.03, 1.05, g); h.rotation.y = -side * 0.28;
    scissors.add(g);
    return g;
  };
  const blades = [blade(1), blade(-1)];
  solid(new THREE.CylinderGeometry(0.075, 0.075, 0.16, 24), steel, 0, 0.05, 0, scissors);

  // ----- layout -----
  const REST = new THREE.Vector3(-1.5, CT / 2 + 0.005, 0.5), REST_YAW = 0.14;
  const TAP = new THREE.Vector3(1.65, 0.62, 1.45);
  let wide = true, fit = 1, p = 0;
  const layout = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    wide = w > 900;
    camera.aspect = w / h;
    const reach = 2 * 11 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    fit = Math.max(1, wide ? 7.4 / (reach * 0.58) : 7.2 / reach);
    // the table sits right of the words on a wide screen, and below them on a phone
    camera.setViewOffset(w, h, wide ? -w * 0.2 : 0, wide ? -h * 0.05 : -h * 0.13, w, h);
    camera.updateProjectionMatrix();
    scene.fog = new THREE.Fog("#141413", 17 * fit, 34 * fit);
    render();
  };

  // ----- one frame -----
  const look = new THREE.Vector3();
  let time = 0, mx = 0, my = 0;
  const onMove = (e: PointerEvent) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; };
  addEventListener("pointermove", onMove);
  // camera: scroll position, yaw, height angle, distance, and the spot on the table it looks at
  const PATH = [
    [0, -0.5, 0.72, 13.5, -0.6, 0.3], [0.2, -0.14, 0.96, 11.4, -0.4, 0.1], [0.37, 0.16, 0.86, 11.6, 0.5, -0.4],
    [0.5, 0.04, 1.08, 12, 0.1, -0.7], [0.63, 0.22, 0.84, 11.4, 0.7, -0.6], [0.83, -0.2, 0.92, 10.6, -0.8, 0.4], [1, -0.06, 1.12, 12, -0.3, -0.2],
  ];

  function render() {
    // the card: slid onto the table, carried to the machine twice, then left where it lies
    const slide = out(win(p, 0.01, 0.17));
    const go = inOut(win(p, 0.27, 0.35)) - inOut(win(p, 0.372, 0.445)) + inOut(win(p, 0.525, 0.59)) - inOut(win(p, 0.612, 0.69));
    const arc = Math.sin(Math.PI * go);
    card.position.lerpVectors(REST, TAP, go);
    card.position.x -= (1 - slide) * 6.5; card.position.z += (1 - slide) * 1.6;
    card.position.y += arc * 1.15 + (go > 0.98 ? Math.sin(win(p, 0.355, 0.375) * Math.PI) * -0.07 + Math.sin(win(p, 0.595, 0.615) * Math.PI) * -0.07 : 0);
    card.rotation.set(arc * 0.22, lerp(REST_YAW, TERM_YAW, go) - (1 - slide) * 1.1, -arc * 0.16 + go * 0.05);

    // the cut
    const cut = out(win(p, 0.855, 0.925));
    halves.forEach((h, i) => { const side = i ? 1 : -1; h.position.set(side * cut * 0.2, i ? Math.sin(win(p, 0.855, 0.91) * Math.PI) * 0.22 : 0, i ? cut * 0.1 : -cut * 0.04); h.rotation.z = -side * cut * 0.11; });
    chip.position.x = x0 + 0.46 - cut * 0.2;
    const arrive = out(win(p, 0.755, 0.835)), leave = inOut(win(p, 0.915, 0.985));
    const shut = inOut(win(p, 0.842, 0.872)), open = 0.36 * (1 - shut) + 0.02 + leave * 0.3;
    scissors.visible = arrive > 0 && leave < 1;
    const cx = Math.cos(REST_YAW), sx = Math.sin(REST_YAW), back = 1.34 + (1 - arrive) * 6 + leave * 6 - smooth(win(p, 0.83, 0.865)) * 0.2;
    scissors.position.set(REST.x + CUT * SIZE * cx + back * sx, 0.1 + (1 - arrive) * 0.8 + leave * 0.8, REST.z - CUT * SIZE * sx + back * cx);
    scissors.rotation.y = REST_YAW + 0.03;
    blades[0].rotation.y = -open; blades[1].rotation.y = open;

    // the machine
    const declined = p > 0.597 && p < 0.755, revoked = p > 0.87, ok = p > 0.357 && p < 0.525;
    drawScreen(revoked ? "dead" : declined ? "no" : ok ? "ok" : p > 0.525 && p <= 0.597 ? "ask40" : p > 0.21 && p <= 0.357 ? "ask20" : "idle");
    ledMat.emissive.set(ok ? "#35d27c" : declined || revoked ? "#ff4038" : "#000000"); ledMat.emissiveIntensity = 2;
    terminal.position.x = TERM.x + (p > 0.6 && p < 0.64 ? Math.sin(p * 1100) * 0.045 * (1 - win(p, 0.6, 0.64)) : 0);

    feed(paid, inOut(win(p, 0.375, 0.47)), inOut(win(p, 0.5, 0.575)), new THREE.Vector3(-1.75, 0, -0.85), 0.42);
    feed(refused, inOut(win(p, 0.615, 0.71)), 0, slot, TERM_YAW);
    slats.position.y = p * 2.9; // the afternoon moves on

    let j = 0; while (j < PATH.length - 2 && p > PATH[j + 1][0]) j++;
    const a = PATH[j], b = PATH[j + 1], f = smooth(win(p, a[0], b[0]));
    const [, yaw, high, dist, tx, tz] = a.map((v, i) => lerp(v, b[i], f));
    const drift = still ? 0 : Math.sin(time * 0.25) * 0.012; // a hand-held breath
    const ya = yaw + mx * 0.06 + drift, el = high - my * 0.04, d = dist * fit;
    look.set(wide ? tx : tx * 0.6 + 0.2, 0, tz);
    camera.position.set(look.x + Math.sin(ya) * Math.cos(el) * d, Math.sin(el) * d, look.z + Math.cos(ya) * Math.cos(el) * d);
    camera.lookAt(look);
    renderer.render(scene, camera);
  }

  const clock = new THREE.Clock();
  document.fonts?.ready.then(() => { drawCard(); shownScreen = ""; render(); });
  renderer.compile(scene, camera);
  const ro = new ResizeObserver(layout); ro.observe(host); layout();
  const io = new IntersectionObserver(([e]) => {
    if (still) return;
    clock.getDelta();
    renderer.setAnimationLoop(e.isIntersecting ? () => { time += Math.min(0.05, clock.getDelta()); render(); } : null);
  });
  io.observe(host);

  return {
    set(v) { p = v; if (still) render(); },
    dispose() {
      renderer.setAnimationLoop(null); io.disconnect(); ro.disconnect(); removeEventListener("pointermove", onMove);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      textures.forEach((t) => t.dispose()); scene.environment?.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
