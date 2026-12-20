// The shared credit story as a real 3D scene, driven by scroll progress p (0..1):
// grant: thousands of sparks swirl into an emerald card. spend: coins stream to the merchant.
// limit: a shield closes round the merchant and throws the coins back. revoke: a lock drops and the card shatters.
import * as THREE from "three";
import { drawUsdc, loaded } from "./coin-marks";
import { smooth, win, sharedState } from "./shared-state";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const out = (t: number) => 1 - Math.pow(1 - t, 3);
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const W = 1024, H = 646, CW = 5.2, CH = (CW * H) / W, R = 0.28, D = 0.14;
export interface SharedScene { set: (p: number) => void; dispose: () => void }

export function initShared(host: HTMLElement, canvas: HTMLCanvasElement, fonts: { sans: string; mono: string }, still = false): SharedScene | null {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }); }
  catch { return null; } // no WebGL: the words and the on-chain links are still there
  const dpr = Math.min(devicePixelRatio, 1.5);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#030d0a");
  scene.fog = new THREE.Fog("#030d0a", 26, 60);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.28;
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 120);
  scene.add(new THREE.HemisphereLight(0xdfffee, 0x04251a, 0.7));
  const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(-6, 7, 8); scene.add(key);
  const rim = new THREE.PointLight(0x2bffa4, 26, 30); rim.position.set(4, -1, -3); scene.add(rim);
  const warm = new THREE.PointLight(0xffd27a, 10, 25); warm.position.set(-5, 3, 3); scene.add(warm);

  const textures: THREE.Texture[] = [];
  const canvasTex = (w: number, h: number, paint?: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; textures.push(tex);
    paint?.(g);
    return { g, tex };
  };

  // the real USDC logo, the same one the app shows, over our own drawn mark (which always shows, see coin-marks.ts)
  const logo = new Image(); logo.crossOrigin = "anonymous";
  const usdc = (g: CanvasRenderingContext2D, x: number, y: number, s: number) => { drawUsdc(g, x, y, s); if (loaded(logo)) g.drawImage(logo, x, y, s, s); };
  let gone = false;

  // ----- the card face, redrawn only when a number on it changes -----
  const face = canvasTex(W, H);
  let drawn = "";
  const drawFace = (left: number, used: number, status: string) => {
    const key = left.toFixed(2) + status;
    if (key === drawn) return;
    drawn = key;
    const g = face.g, bad = status !== "ACTIVE";
    g.clearRect(0, 0, W, H); g.save(); g.beginPath(); g.roundRect(0, 0, W, H, (R / CW) * W); g.clip();
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#06281c"); bg.addColorStop(0.5, "#0f5a3f"); bg.addColorStop(1, "#04190f");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.lineWidth = 1.4;
    for (let k = 0; k < 44; k++) { g.save(); g.translate(W * 0.82, H * 0.34); g.rotate((k * Math.PI) / 44); g.beginPath(); g.ellipse(0, 0, 480, 120 + (k % 3) * 8, 0, 0, Math.PI * 2); g.strokeStyle = `rgba(150,235,190,${0.07 + 0.05 * (k % 2)})`; g.stroke(); g.restore(); }
    g.lineWidth = 5; g.strokeStyle = bad ? "#ff5d5d" : "#d8bd74"; g.beginPath(); g.roundRect(14, 14, W - 28, H - 28, 42); g.stroke();
    g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillStyle = "#eafff3";
    g.font = `700 46px ${fonts.sans}`; g.fillText("SWITCH", 68, 108);
    g.font = `500 22px ${fonts.mono}`; g.fillStyle = "#9fd9bd"; g.fillText("SHARED CREDIT LINE", 70, 144);
    g.textAlign = "right"; g.font = `600 26px ${fonts.mono}`; g.fillStyle = bad ? "#ff8a8a" : "#7dffbd"; g.fillText("● " + status, W - 68, 108);
    const gold = g.createLinearGradient(70, 200, 200, 300); gold.addColorStop(0, "#fbeab0"); gold.addColorStop(0.5, "#d4b05c"); gold.addColorStop(1, "#9c7a2e");
    g.fillStyle = gold; g.beginPath(); g.roundRect(70, 196, 132, 100, 18); g.fill();
    g.strokeStyle = "rgba(70,45,0,.55)"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(70, 246); g.lineTo(202, 246); g.moveTo(114, 196); g.lineTo(114, 296); g.moveTo(158, 196); g.lineTo(158, 296); g.stroke();
    g.textAlign = "left"; g.fillStyle = "#ffffff"; g.font = `700 128px ${fonts.sans}`; g.fillText(left.toFixed(2), 66, 446);
    const tw = g.measureText(left.toFixed(2)).width; g.font = `500 36px ${fonts.sans}`; g.fillStyle = "#bfe9d4"; usdc(g, 90 + tw, 409, 42); g.fillText("USDC left", 144 + tw, 446);
    g.fillStyle = "rgba(255,255,255,.18)"; g.beginPath(); g.roundRect(70, 478, W - 140, 14, 7); g.fill();
    g.fillStyle = bad ? "#ff6b6b" : "#e6c878"; if (used > 0.05) { g.beginPath(); g.roundRect(70, 478, (W - 140) * (used / 50), 14, 7); g.fill(); }
    g.font = `500 25px ${fonts.mono}`; g.fillStyle = "#cdeedd"; g.fillText("DELEGATE  GD7N…3SYJ", 70, 566);
    g.textAlign = "right"; g.fillText("LIMIT 50 · 24H", W - 68, 566);
    g.restore(); face.tex.needsUpdate = true;
  };
  drawFace(50, 0, "ACTIVE");
  const back = canvasTex(W, H, (g) => {
    g.beginPath(); g.roundRect(0, 0, W, H, (R / CW) * W); g.clip();
    const bg = g.createLinearGradient(W, 0, 0, H); bg.addColorStop(0, "#0d4a34"); bg.addColorStop(1, "#04150e");
    g.fillStyle = bg; g.fillRect(0, 0, W, H); g.fillStyle = "#010806"; g.fillRect(0, 96, W, 130);
    g.fillStyle = "#d8bd74"; g.textAlign = "center"; g.font = `600 28px monospace`; g.fillText("ENFORCED ON CHAIN", W / 2, H - 80);
  });

  // ----- the card -----
  const rig = new THREE.Group(); scene.add(rig);
  const card = new THREE.Group(); rig.add(card);
  const shape = new THREE.Shape(), x0 = -CW / 2, y0 = -CH / 2;
  shape.moveTo(x0 + R, y0); shape.lineTo(-x0 - R, y0); shape.quadraticCurveTo(-x0, y0, -x0, y0 + R); shape.lineTo(-x0, -y0 - R);
  shape.quadraticCurveTo(-x0, -y0, -x0 - R, -y0); shape.lineTo(x0 + R, -y0); shape.quadraticCurveTo(x0, -y0, x0, -y0 - R);
  shape.lineTo(x0, y0 + R); shape.quadraticCurveTo(x0, y0, x0 + R, y0);
  const body = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: false, curveSegments: 16 }); body.translate(0, 0, -D / 2);
  const edge = new THREE.MeshBasicMaterial({ color: "#8a7338", toneMapped: false });
  card.add(new THREE.Mesh(body, edge));
  const faceGeo = new THREE.ShapeGeometry(shape, 16);
  { const p = faceGeo.attributes.position, uv = faceGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - x0) / CW, (p.getY(i) - y0) / CH); }
  // unlit: no light can wash out the card's own numbers
  const faceMat = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, color: new THREE.Color().setScalar(0.82), fog: false, toneMapped: false });
  const front = new THREE.Mesh(faceGeo, faceMat(face.tex)); front.position.z = D / 2 + 0.002; card.add(front);
  const rear = new THREE.Mesh(faceGeo, faceMat(back.tex)); rear.position.z = -D / 2 - 0.002; rear.rotation.y = Math.PI; card.add(rear);

  // the same face cut into triangles, for the moment it is revoked
  const COLS = 14, ROWS = 9;
  const pos: number[] = [], uvs: number[] = [], cen: number[] = [], rnd: number[] = [], bary: number[] = [];
  const pt = (i: number, j: number): [number, number] => [
    x0 + (i / COLS) * CW + (i % COLS ? (hash(i * 31 + j) - 0.5) * (CW / COLS) * 0.8 : 0),
    y0 + (j / ROWS) * CH + (j % ROWS ? (hash(j * 57 + i) - 0.5) * (CH / ROWS) * 0.8 : 0)];
  let tri = 0;
  for (let i = 0; i < COLS; i++) for (let j = 0; j < ROWS; j++) {
    const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
    for (const t of [[a, b, c], [a, c, d]]) {
      const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3, r = [hash(tri), hash(tri + 999), hash(tri + 1999), hash(tri + 2999)];
      t.forEach(([x, y], k) => { pos.push(x, y, D / 2); uvs.push((x - x0) / CW, (y - y0) / CH); cen.push(cx, cy, D / 2); rnd.push(...r); bary.push(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0); });
      tri++;
    }
  }
  const shardGeo = new THREE.BufferGeometry();
  shardGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); shardGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  shardGeo.setAttribute("aCenter", new THREE.Float32BufferAttribute(cen, 3)); shardGeo.setAttribute("aRand", new THREE.Float32BufferAttribute(rnd, 4));
  shardGeo.setAttribute("aBary", new THREE.Float32BufferAttribute(bary, 3)); shardGeo.computeVertexNormals();
  const uBreak = { value: 0 };
  const shardMat = new THREE.MeshStandardMaterial({ map: face.tex, color: 0x000000, emissive: 0xffffff, emissiveMap: face.tex, emissiveIntensity: 0.82, roughness: 1, side: THREE.DoubleSide, alphaTest: 0.5, toneMapped: false });
  shardMat.onBeforeCompile = (s) => {
    s.uniforms.uBreak = uBreak;
    s.vertexShader = "attribute vec3 aCenter; attribute vec4 aRand; attribute vec3 aBary; uniform float uBreak; varying vec3 vBary;\n" + s.vertexShader
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        vec3 ax = normalize(aRand.xyz - 0.5 + 0.001); float an = uBreak * (aRand.w * 9.0 + 2.0); float cs = cos(an), sn = sin(an), oc = 1.0 - cs;
        mat3 Rm = mat3(oc*ax.x*ax.x+cs, oc*ax.x*ax.y+ax.z*sn, oc*ax.z*ax.x-ax.y*sn, oc*ax.x*ax.y-ax.z*sn, oc*ax.y*ax.y+cs, oc*ax.y*ax.z+ax.x*sn, oc*ax.z*ax.x+ax.y*sn, oc*ax.y*ax.z-ax.x*sn, oc*ax.z*ax.z+cs);
        objectNormal = Rm * objectNormal;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec3 dir = normalize(vec3(aCenter.xy * 0.55 + (aRand.xy - 0.5) * 1.8, (aRand.z - 0.3) * 2.6));
        transformed = Rm * (position - aCenter) * (1.0 - uBreak * 0.25) + aCenter + dir * uBreak * (2.0 + aRand.w * 6.0);
        transformed.y -= uBreak * uBreak * aRand.x * 2.5; vBary = aBary;`);
    s.fragmentShader = "uniform float uBreak; varying vec3 vBary;\n" + s.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float ed = 1.0 - smoothstep(0.0, 0.07, min(min(vBary.x, vBary.y), vBary.z));
        totalEmissiveRadiance += vec3(3.0, 0.45, 0.25) * ed * step(0.001, uBreak);`);
  };
  const shards = new THREE.Mesh(shardGeo, shardMat); shards.visible = false; shards.frustumCulled = false; rig.add(shards);

  // ----- sparks that become the card -----
  const N = 7000, to = new Float32Array(N * 3), from = new Float32Array(N * 3), delay = new Float32Array(N), col = new Float32Array(N * 3);
  const mint = new THREE.Color("#4dffae"), gold = new THREE.Color("#ffd477"), tmpC = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const rim_ = i % 4 === 0, s = hash(i * 3 + 1), t = hash(i * 7 + 2), side = i % 16 >> 2;
    to.set(rim_ ? (side < 2 ? [x0 + s * CW, side ? y0 : -y0, D / 2] : [side === 2 ? x0 : -x0, y0 + t * CH, D / 2]) : [x0 + s * CW, y0 + t * CH, D / 2], i * 3);
    const th = hash(i + 11) * Math.PI * 2, ph = Math.acos(2 * hash(i + 23) - 1), r = 6 + hash(i + 37) * 9;
    from.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.6, r * Math.sin(ph) * Math.sin(th)], i * 3);
    delay[i] = hash(i + 51); tmpC.copy(rim_ ? gold : mint).multiplyScalar(0.6 + hash(i + 71)); col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  const uT = { value: 0 }, uTime = { value: 0 }, uFade = { value: 1 }, uPx = { value: 800 };
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(to, 3)); sparkGeo.setAttribute("aFrom", new THREE.BufferAttribute(from, 3));
  sparkGeo.setAttribute("aDelay", new THREE.BufferAttribute(delay, 1)); sparkGeo.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.ShaderMaterial({
    uniforms: { uT, uTime, uFade, uPx }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aFrom; attribute float aDelay; attribute vec3 aCol; uniform float uT, uTime, uPx; varying vec3 vC;
      void main() { float t = clamp((uT - aDelay * 0.45) / 0.55, 0.0, 1.0); t = t * t * (3.0 - 2.0 * t);
        float sw = (1.0 - t) * 3.4 + uTime * 0.12 * (1.0 - t); vec3 a = aFrom; a.xz = mat2(cos(sw), -sin(sw), sin(sw), cos(sw)) * a.xz;
        vec4 mv = modelViewMatrix * vec4(mix(a, position, t), 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.035 + aDelay * 0.04) * uPx / -mv.z; vC = aCol; }`,
    fragmentShader: `uniform float uFade; varying vec3 vC; void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vC, (1.0 - d * 2.0) * uFade); }`,
  }));
  sparks.frustumCulled = false; rig.add(sparks);

  // ----- room: drifting dust, a moving floor grid, a glow behind the card -----
  const dustPos = new Float32Array(1400 * 3);
  for (let i = 0; i < 1400; i++) dustPos.set([(hash(i + 5) - 0.5) * 44, (hash(i + 6) - 0.4) * 22, (hash(i + 7) - 0.65) * 30], i * 3);
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: "#7dffc4", size: 0.05, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(dust);
  const uScroll = { value: 0 }, uTint = { value: new THREE.Color("#17b377") };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShaderMaterial({
    uniforms: { uScroll, uTint }, transparent: true, depthWrite: false,
    vertexShader: `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uScroll; uniform vec3 uTint; varying vec3 vW;
      void main() { vec2 c = vW.xz * 0.55 + vec2(0.0, uScroll); vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c); float l = 1.0 - min(min(g.x, g.y), 1.0);
        float f = 1.0 - smoothstep(4.0, 30.0, length(vW.xz)); gl_FragColor = vec4(uTint, l * f * 0.6); }`,
  }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const glowTex = canvasTex(256, 256, (g) => { const r = g.createRadialGradient(128, 128, 0, 128, 128, 128); r.addColorStop(0, "rgba(255,255,255,.55)"); r.addColorStop(0.45, "rgba(255,255,255,.14)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 256, 256); }).tex;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: "#11a06a", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.set(0, 0, -5); glow.scale.set(18, 13, 1); glow.material.opacity = 0.6; scene.add(glow);

  // ----- the merchant, and the limit shield round it -----
  const shop = new THREE.Group(); scene.add(shop);
  const cafe = new THREE.Group(); shop.add(cafe);
  const block = (w: number, h: number, d: number, color: string, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.18), new THREE.MeshStandardMaterial({ color, roughness: 0.82, emissive: color, emissiveIntensity: 0.16 }));
    m.position.set(x, y, z); cafe.add(m); return m;
  };
  const panel = (w: number, h: number, map: THREE.Texture, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: false, fog: false }));
    m.position.set(x, y, z); cafe.add(m); return m;
  };
  block(2.3, 0.14, 1.05, "#2c3b35", 0, -0.99, 0.08);   // pavement
  block(2.02, 1.5, 0.6, "#d9ceb4", 0, -0.18, -0.08);   // wall
  block(2.14, 0.1, 0.72, "#7a5a34", 0, 0.61, -0.08);   // roof edge
  // shop window: warm light, shelves, a counter with cups
  const windowTex = canvasTex(400, 320, (g) => {
    const bg = g.createLinearGradient(0, 0, 0, 320); bg.addColorStop(0, "#f0b65c"); bg.addColorStop(1, "#a9642a"); g.fillStyle = bg; g.fillRect(0, 0, 400, 320);
    g.fillStyle = "#6d3f1c"; [96, 160].forEach((y) => { g.fillRect(24, y, 352, 8); for (let x = 44; x < 350; x += 46) g.fillRect(x, y - 30 - (x % 3) * 6, 22, 30 + (x % 3) * 6); });
    g.fillStyle = "#4a2a14"; g.fillRect(0, 232, 400, 88); g.fillStyle = "#fff3df";
    [70, 176, 282].forEach((x) => { g.fillRect(x, 198, 44, 36); g.lineWidth = 7; g.strokeStyle = "#fff3df"; g.beginPath(); g.arc(x + 48, 214, 11, -1.4, 1.4); g.stroke(); });
    g.lineWidth = 16; g.strokeStyle = "#3a2717"; g.strokeRect(0, 0, 400, 320); g.fillStyle = "#3a2717"; g.fillRect(196, 0, 8, 232);
  }).tex;
  panel(1.06, 0.85, windowTex, -0.37, -0.36, 0.225);
  // the door, with the sign that answers the payment
  block(0.62, 1.12, 0.06, "#3a2717", 0.58, -0.36, 0.22);
  const board = canvasTex(256, 420);
  let boardText = "";
  const drawBoard = (state: "OPEN" | "PAID" | "DECLINED") => {
    if (state === boardText) return;
    boardText = state;
    const g = board.g, c = state === "PAID" ? "#1f8a58" : state === "DECLINED" ? "#b8333b" : "#22443a";
    g.clearRect(0, 0, 256, 420); g.fillStyle = "#16251f"; g.fillRect(0, 0, 256, 420);
    g.fillStyle = c; g.beginPath(); g.roundRect(22, 70, 212, 190, 20); g.fill();
    g.strokeStyle = "#ffffff"; g.lineWidth = 16; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath();
    if (state === "PAID") { g.moveTo(84, 140); g.lineTo(115, 170); g.lineTo(176, 108); g.stroke(); }
    else if (state === "DECLINED") { g.moveTo(94, 106); g.lineTo(162, 174); g.moveTo(162, 106); g.lineTo(94, 174); g.stroke(); }
    g.fillStyle = "#ffffff"; g.textAlign = "center"; g.font = `700 ${state === "DECLINED" ? 34 : 46}px ${fonts.sans}`; g.fillText(state, 128, state === "OPEN" ? 182 : 232);
    g.fillStyle = "#d8bd74"; g.beginPath(); g.arc(34, 330, 12, 0, Math.PI * 2); g.fill(); // handle
    board.tex.needsUpdate = true;
  };
  drawBoard("OPEN");
  panel(0.52, 0.86, board.tex, 0.58, -0.36, 0.255);
  // striped awning with a scalloped edge
  for (let i = 0; i < 8; i++) {
    const color = i % 2 ? "#f3efe4" : "#b8443c", x = -0.9625 + i * 0.275;
    const flap = block(0.275, 0.05, 0.56, color, x, 0.3, 0.42); flap.rotation.x = 0.5;
    const scallop = new THREE.Mesh(new THREE.CircleGeometry(0.1375, 24, Math.PI, Math.PI), new THREE.MeshStandardMaterial({ color, roughness: 0.85, emissive: color, emissiveIntensity: 0.16, side: THREE.DoubleSide }));
    scallop.position.set(x, 0.166, 0.67); cafe.add(scallop);
  }
  // name board on the roof
  const nameTex = canvasTex(640, 160);
  const drawName = () => {
    const g = nameTex.g; g.clearRect(0, 0, 640, 160); g.fillStyle = "#16251f"; g.beginPath(); g.roundRect(4, 4, 632, 152, 30); g.fill(); g.lineWidth = 6; g.strokeStyle = "#d8bd74"; g.stroke();
    g.strokeStyle = "#f3efe4"; g.lineWidth = 9; g.lineCap = "round";
    g.beginPath(); g.roundRect(62, 66, 66, 52, [4, 4, 24, 24]); g.stroke(); g.beginPath(); g.arc(134, 86, 15, -1.4, 1.4); g.stroke();
    [78, 98].forEach((x) => { g.beginPath(); g.moveTo(x, 52); g.quadraticCurveTo(x + 10, 42, x, 30); g.stroke(); });
    g.fillStyle = "#f3efe4"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = `700 76px ${fonts.sans}`; g.fillText("CAFÉ", 385, 84);
    nameTex.tex.needsUpdate = true;
  };
  drawName();
  panel(1.5, 0.375, nameTex.tex, 0, 0.86, 0.1);
  const tagC = canvasTex(512, 128);
  let tagText = "";
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagC.tex, transparent: true, depthWrite: false }));
  tag.scale.set(2.6, 0.65, 1);
  const drawTag = (v: number) => {
    const t = "+" + v.toFixed(2);
    if (t === tagText) return;
    tagText = t;
    const g = tagC.g; g.clearRect(0, 0, 512, 128); g.textAlign = "left";
    g.font = `700 58px ${fonts.sans}`;
    const label = t + " USDC", icon = 72, left = (512 - icon - g.measureText(label).width) / 2;
    usdc(g, left, 14, 60);
    g.fillStyle = "#ffffff"; g.fillText(label, left + icon, 66);
    g.fillStyle = "#8fbcd8"; g.textAlign = "center"; g.font = `500 28px ${fonts.mono}`; g.fillText("MERCHANT", 256, 110);
    tagC.tex.needsUpdate = true;
  };
  shop.add(tag);
  const uShield = { value: 0 }, uHit = { value: 0 }, hitDir = new THREE.Vector3(-0.7, -0.45, 0.55).normalize();
  const SR = 1.5;
  const shield = new THREE.Mesh(new THREE.SphereGeometry(SR, 48, 32), new THREE.ShaderMaterial({
    uniforms: { uShield, uHit, uDir: { value: hitDir } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vN, vV, vP; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = -mv.xyz; vP = normalize(position); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uShield, uHit; uniform vec3 uDir; varying vec3 vN, vV, vP;
      void main() { float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float a = acos(clamp(dot(vP, uDir), -1.0, 1.0)); float wave = smoothstep(0.14, 0.0, abs(a - uHit * 2.6)) * (1.0 - uHit) * step(0.001, uHit);
        gl_FragColor = vec4(vec3(1.0, 0.22, 0.24) * (f * 1.5 + wave * 2.5 + 0.05), uShield); }`,
  }));
  const wireMat = new THREE.LineBasicMaterial({ color: new THREE.Color("#ff4d55").multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(SR * 1.01, 2), 1), wireMat);
  shop.add(shield, wire);

  // ----- coins -----
  const coinFace = canvasTex(256, 256);
  const drawCoin = () => {
    const g = coinFace.g; g.fillStyle = "#2775ca"; g.fillRect(0, 0, 256, 256);
    usdc(g, 0, 0, 256);
    coinFace.tex.needsUpdate = true;
  };
  drawCoin();
  const coinGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.07, 40); coinGeo.rotateX(Math.PI / 2); coinGeo.rotateZ(Math.PI / 2); // stands the logo upright on the near face
  const SPEND = 30, OVER = 16, COINS = SPEND + OVER, TRAIL = 14;
  const coinMat = () => new THREE.MeshBasicMaterial({ map: coinFace.tex, toneMapped: false });
  const coins = new THREE.InstancedMesh(coinGeo, [new THREE.MeshBasicMaterial({ color: "#1c5a9e", toneMapped: false }), coinMat(), coinMat()], COINS);
  const paidTint = new THREE.Color("#ffffff"), bouncedTint = new THREE.Color("#ff7a80");
  coins.frustumCulled = false; scene.add(coins);
  const blue = new THREE.Color("#2f9bff").multiplyScalar(1.5), red = new THREE.Color("#ff4550").multiplyScalar(1.5);
  const trailPos = new Float32Array(COINS * TRAIL * 3), trailCol = new Float32Array(COINS * TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry(); trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3)); trailGeo.setAttribute("color", new THREE.BufferAttribute(trailCol, 3));
  const trails = new THREE.Points(trailGeo, new THREE.PointsMaterial({ size: 0.16, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  trails.frustumCulled = false; scene.add(trails);

  // ----- shockwaves and the lock -----
  const wave = (color: string) => { const m = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); scene.add(m); return m; };
  const waves = [wave("#46ffb0"), wave("#ff4550"), wave("#ffc16b")];
  const lock = new THREE.Group(); scene.add(lock);
  const lockMat = new THREE.MeshStandardMaterial({ color: "#e0313f", metalness: 0.85, roughness: 0.22, emissive: "#6a0812" });
  const lockBody = new THREE.Mesh(new RoundedBoxGeometry(1.7, 1.35, 0.55, 4, 0.2), lockMat);
  const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.14, 16, 48, Math.PI), lockMat); shackle.position.y = 0.95;
  const leg = new THREE.CylinderGeometry(0.14, 0.14, 0.36, 16);
  const legL = new THREE.Mesh(leg, lockMat), legR = new THREE.Mesh(leg, lockMat); legL.position.set(-0.55, 0.78, 0); legR.position.set(0.55, 0.78, 0);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.16, 32), new THREE.MeshBasicMaterial({ color: "#2a0206" })); hole.position.z = 0.29;
  lock.add(lockBody, shackle, legL, legR, hole);

  // no bloom: nothing on this stage can flare. Glows are drawn where they are wanted, as soft sprites.

  // ----- layout -----
  let wide = true, dist = 14;
  const shopAt = new THREE.Vector3();
  const layout = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    wide = w > 900;
    camera.aspect = w / h;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    dist = wide ? Math.max(13.5, 9.4 / (2 * tan * camera.aspect * 0.58)) : Math.max(15, 6.6 / (2 * tan * camera.aspect));
    // move the stage right of the words on a wide screen, and below them on a phone
    camera.setViewOffset(w, h, wide ? -w * 0.19 : 0, wide ? 0 : -h * 0.1, w, h);
    camera.updateProjectionMatrix();
    uPx.value = (h * dpr) / (2 * tan);
    if (wide) shopAt.set(3.25, 1.75, -1.2); else shopAt.set(1.4, 2.95, -1.2);
    floor.position.y = wide ? -3.3 : -4.4; tag.position.set(wide ? 0 : -2.75, wide ? 1.55 : 0.1, 0); // above the cafe on a wide screen, beside it on a phone: never behind the card
    render();
  };

  // ----- one frame -----
  const M = new THREE.Object3D(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), V = new THREE.Vector3(), hitAt = new THREE.Vector3();
  const bez = (u: number, out_: THREE.Vector3) => out_.set(0, 0, 0).addScaledVector(A, (1 - u) * (1 - u)).addScaledVector(B, 2 * u * (1 - u)).addScaledVector(C, u * u);
  /** Where coin i is at scroll position p, or false when it is not in flight. */
  const coinAt = (i: number, p: number, pos_: THREE.Vector3) => {
    const over = i >= SPEND, k = over ? i - SPEND : i;
    const u = over ? win(p, 0.545 + k * 0.009, 0.645 + k * 0.009) : win(p, 0.27 + k * 0.0052, 0.37 + k * 0.0052);
    if (u <= 0 || u >= 1) return 0;
    const a = hash(i + 3) - 0.5, b = hash(i + 9) - 0.5;
    A.set(1.2 + a * 1.2, -0.2 + b * 1.1, 0.5);
    C.copy(over ? hitAt : shopAt);
    B.copy(A).lerp(C, 0.5); B.x += a * 3.4; B.y += 1.2 + b * 2.4; B.z += 3.2 + hash(i + 17) * 2.4;
    if (!over) bez(smooth(u), pos_);
    else if (u < 0.55) bez(smooth(u / 0.55), pos_);
    else { const v = (u - 0.55) / 0.45; pos_.copy(C).addScaledVector(hitDir, v * (2.2 + a * 2)); pos_.x += a * v * 3; pos_.y -= v * v * (3 + b * 2); pos_.z += v * 1.5; }
    return u;
  };
  let p = 0, time = 0, mx = 0, my = 0;
  const repaint = () => { if (gone) return; drawn = ""; tagText = ""; boardText = ""; drawCoin(); drawName(); render(); };
  document.fonts?.ready.then(repaint);
  logo.onload = repaint;
  fetch("/api/coin-logos").then((r) => r.json()).then((l: Record<string, string>) => { if (l.USDC && !gone) logo.src = l.USDC; }).catch(() => {});
  const onMove = (e: PointerEvent) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; };
  addEventListener("pointermove", onMove);

  function render() {
    const s = sharedState(p);
    const grant = win(p, 0.0, 0.17), solid = smooth(win(p, 0.14, 0.19)), brk = out(win(p, 0.815, 0.99)), drop = win(p, 0.755, 0.815);
    const shieldOn = smooth(win(p, 0.505, 0.55)) * (1 - smooth(win(p, 0.73, 0.77)));
    const hits = win(p, 0.6, 0.73), shake = s.declined ? Math.sin(p * 900) * 0.07 * (1 - hits * 0.7) : 0;
    drawFace(s.left, s.used, s.revoked ? "REVOKED" : s.declined ? "DECLINED" : "ACTIVE");
    drawTag(s.used);

    uT.value = still ? 1 : grant; uTime.value = time; uFade.value = 1 - smooth(win(p, 0.15, 0.215)); sparks.visible = uFade.value > 0;
    const spin = 1 - out(win(p, 0.12, 0.26));
    rig.position.set(shake, (wide ? -0.15 : 0) + Math.sin(time * 0.8) * 0.09, 0);
    rig.rotation.set(-0.1 + Math.sin(time * 0.5) * 0.03 + my * 0.12, spin * -1.1 + Math.sin(time * 0.35) * 0.07 + mx * 0.25 + Math.sin(p * Math.PI * 3) * 0.14, -0.04 + shake * 0.3);
    card.visible = solid > 0 && brk === 0; card.scale.setScalar(0.9 + solid * 0.1);
    shards.visible = brk > 0; uBreak.value = brk;

    shop.position.copy(shopAt);
    const shopIn = out(win(p, 0.23, 0.3)) * (1 - win(p, 0.78, 0.83));
    shop.scale.setScalar(Math.max(0.001, shopIn)); shop.visible = shopIn > 0;
    cafe.rotation.y = -0.22 + Math.sin(time * 0.7) * 0.06 + mx * 0.2;
    drawBoard(s.declined ? "DECLINED" : s.used > 19.9 ? "PAID" : "OPEN");
    uShield.value = shieldOn; wireMat.opacity = shieldOn * 0.75; shield.visible = wire.visible = shieldOn > 0;
    shield.scale.setScalar(1.5 - 0.5 * shieldOn); wire.scale.copy(shield.scale); wire.rotation.y = time * 0.25 + p * 3;
    uHit.value = s.declined ? (win(p, 0.6, 0.73) * 5) % 1 : 0;
    hitAt.copy(shopAt).addScaledVector(hitDir, SR);

    for (let i = 0; i < COINS; i++) {
      const u = coinAt(i, p, V), bounced = i >= SPEND && u > 0.55;
      M.position.copy(V); M.rotation.set(Math.sin(u * 9 + i) * 0.45, Math.sin(u * 7 + i * 0.7) * 0.7, Math.sin(i * 2.3) * 0.25);
      M.scale.setScalar(u ? Math.min(1, u * 7, (1 - u) * 7) * (0.75 + hash(i) * 0.45) : 0);
      M.updateMatrix(); coins.setMatrixAt(i, M.matrix);
      const c = bounced ? red : blue; coins.setColorAt(i, bounced ? bouncedTint : paidTint);
      for (let t = 0; t < TRAIL; t++) {
        const o = (i * TRAIL + t) * 3, on = u && coinAt(i, p - t * 0.0022, V);
        if (on) { trailPos.set([V.x, V.y, V.z], o); const f = 1 - t / TRAIL; trailCol.set([c.r * f * 0.6, c.g * f * 0.6, c.b * f * 0.6], o); }
        else trailCol.set([0, 0, 0], o);
      }
    }
    coins.instanceMatrix.needsUpdate = true; if (coins.instanceColor) coins.instanceColor.needsUpdate = true;
    trailGeo.attributes.position.needsUpdate = true; trailGeo.attributes.color.needsUpdate = true;

    [[0.17, 0.29], [0.815, 0.93], [0.47, 0.53]].forEach(([a, b], i) => {
      const u = win(p, a, b), m = waves[i];
      m.visible = u > 0 && u < 1; m.scale.setScalar((i === 2 ? 0.8 : 1.5) + out(u) * (i === 2 ? 2.2 : 9));
      if (i === 2) m.position.copy(shopAt); else m.position.set(0, 0, 0.4);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.45;
    });
    const land = out(drop);
    lock.visible = drop > 0;
    lock.position.set(0, (wide ? -0.15 : 0) + (1 - land) * 7 + brk * 0.1, 1.1 + brk * 1.2);
    lock.rotation.set(0, (1 - land) * Math.PI * 3 + Math.sin(time * 0.8) * 0.2, (1 - land) * 0.6);
    lock.scale.setScalar(1 + Math.sin(win(p, 0.815, 0.87) * Math.PI) * 0.35);

    const bad = s.declined || s.revoked;
    glow.material.color.set(bad ? "#a3202c" : "#11a06a"); rim.color.set(bad ? "#ff3b45" : "#2bffa4"); uTint.value.set(bad ? "#c02b38" : "#17b377");
    uScroll.value = p * 14 + time * 0.12; dust.rotation.y = time * 0.015 + p * 0.5;

    // the camera circles as you scroll
    const path: [number, number, number, number][] = [[0, -0.55, 0.3, 1.5], [0.2, -0.16, 0.08, 1], [0.36, 0.3, 0.12, 1.04], [0.52, 0.02, 0.05, 1], [0.66, -0.3, 0.1, 0.98], [0.82, 0.04, 0.02, 0.9], [1, 0.2, 0.16, 1.12]];
    let j = 0; while (j < path.length - 2 && p > path[j + 1][0]) j++;
    const [a0, y1, ph1, d1] = path[j], [a1, y2, ph2, d2] = path[j + 1], f = smooth(win(p, a0, a1));
    const yaw = y1 + (y2 - y1) * f + mx * 0.08, pitch = ph1 + (ph2 - ph1) * f - my * 0.05, d = dist * (d1 + (d2 - d1) * f);
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d + shake, Math.sin(pitch) * d + shake * 0.6, Math.cos(yaw) * Math.cos(pitch) * d);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  const clock = new THREE.Clock();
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
      gone = true; renderer.setAnimationLoop(null); io.disconnect(); ro.disconnect(); removeEventListener("pointermove", onMove);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      textures.forEach((t) => t.dispose()); scene.environment?.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
