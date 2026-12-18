// The hero object: two glass pool-orbs with a router ring between them, rendered with three.js. Tokens stream from Pool A through
// the ring into Pool B as you scroll; the ring turns green when the move is checked, then the whole rig leaves.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (x: number, a: number, b: number) => clamp((x - a) / (b - a));

export const BRIEF = "Move my whole XLM-backed USDC loan from Pool A to Pool B, repay nothing upfront, and revert if a single check fails.";

export interface Scene { dispose: () => void }

export function initScene(root: HTMLElement, canvas: HTMLCanvasElement): Scene | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    return null; // no WebGL: the page is still complete without the 3D rig
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100); camera.position.set(0, 0, 16);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9aef0, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-8, 7, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xd2c8ff, 1.5); rim.position.set(6, -2, -4); scene.add(rim);

  const IRIS = new THREE.Color("#6A5CE0"), INK = new THREE.Color("#14121C"), GREEN = new THREE.Color("#3FBF85");
  const rig = new THREE.Group(); scene.add(rig);
  const X = 2.05;

  const glass = () => new THREE.MeshPhysicalMaterial({
    color: "#d8cffa", transmission: 1, thickness: 1.6, roughness: 0.06, ior: 1.35, metalness: 0,
    iridescence: 0.5, iridescenceIOR: 1.3, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.1, attenuationColor: new THREE.Color("#b9aef0"), attenuationDistance: 1.6,
  });
  const orbGeo = new THREE.SphereGeometry(0.95, 64, 48), coreGeo = new THREE.SphereGeometry(0.62, 48, 32);
  const mkPool = (x: number, color: THREE.Color) => {
    const g = new THREE.Group(); g.position.x = x;
    g.add(new THREE.Mesh(orbGeo, glass()));
    const core = new THREE.Mesh(coreGeo, new THREE.MeshPhysicalMaterial({ color, metalness: 0.2, roughness: 0.25, clearcoat: 1, emissive: color, emissiveIntensity: 0.35 }));
    g.add(core); rig.add(g); return core;
  };
  const coreA = mkPool(-X, INK), coreB = mkPool(X, IRIS);

  const ringMat = new THREE.MeshPhysicalMaterial({ color: "#BBB0EF", metalness: 1, roughness: 0.22, clearcoat: 0.6, envMapIntensity: 0.8, emissive: new THREE.Color("#000000") });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.075, 24, 128), ringMat); ring.rotation.y = Math.PI / 2; rig.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.02, 12, 128), ringMat); ring2.rotation.y = Math.PI / 2; rig.add(ring2);

  const N = 44;
  const tokens = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshPhysicalMaterial({ metalness: 0.1, roughness: 0.25, clearcoat: 1 }), N);
  for (let i = 0; i < N; i++) tokens.setColorAt(i, i % 3 === 0 ? IRIS : INK);
  rig.add(tokens);
  const seed = Array.from({ length: N }, (_, i) => ({ ph: i / N, a: Math.random() * Math.PI * 2, r: 0.08 + Math.random() * 0.34 }));

  const sc = document.createElement("canvas"); sc.width = sc.height = 256;
  { const g = sc.getContext("2d")!; const gr = g.createRadialGradient(128, 128, 8, 128, 128, 128); gr.addColorStop(0, "rgba(50,38,120,.38)"); gr.addColorStop(1, "rgba(50,38,120,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  scene.add(shadow);

  // ----- engrave section: scroll types the brief word by word and drives how much of the loan has moved -----
  const engraveEl = root.querySelector<HTMLElement>("#l-engrave")!;
  const q = root.querySelector<HTMLElement>("#l-q")!;
  const chips = [...root.querySelectorAll<HTMLElement>("#l-chips .l-chip")];
  const bar = root.querySelector<HTMLElement>("#l-progBar")!;
  const label = root.querySelector<HTMLElement>("#l-progLabel")!;
  const words = BRIEF.split(" ");
  q.innerHTML = words.map((w) => `<span>${w}</span>`).join(" ");
  const wordEls = [...q.children] as HTMLElement[];
  let shown = -1, pulse = 0, moved = 0, done = 0;
  const engraveProgress = () => clamp((scrollY - engraveEl.offsetTop) / Math.max(1, engraveEl.offsetHeight - innerHeight));
  const updateEngrave = (e: number) => {
    const n = Math.round(win(e, 0.04, 0.5) * words.length);
    if (n !== shown) { shown = n; wordEls.forEach((w, i) => w.classList.toggle("on", i < n)); if (n) pulse = 1; }
    moved = ease(win(e, 0.1, 0.78)); done = win(e, 0.78, 0.9);
    chips.forEach((c, i) => { const v = win(e, 0.72 + i * 0.04, 0.8 + i * 0.04); c.style.opacity = String(v); c.style.transform = `translateY(${(1 - v) * 10}px)`; });
    bar.style.transform = `scaleX(${e})`;
    label.textContent = e < 0.52 ? "Reading your position" : e < 0.74 ? "Building the intent" : "Signed · enforced";
  };

  let mx = 0, my = 0;
  const onMove = (e: PointerEvent) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; };
  addEventListener("pointermove", onMove);
  const layout = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener("resize", layout); layout();
  const clock = new THREE.Clock(), m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), qt = new THREE.Quaternion(), sv = new THREE.Vector3();
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    const travel = clamp(scrollY / engraveEl.offsetTop);
    const leave = clamp((scrollY - (engraveEl.offsetTop + engraveEl.offsetHeight - innerHeight)) / (innerHeight * 0.7));
    updateEngrave(engraveProgress());
    const k = ease(travel), out = ease(leave), wide = innerWidth > 900;
    const vw = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const homeX = wide ? vw * 0.24 : 0, homeY = wide ? 0 : 1.9;
    const x = homeX + Math.sin(k * Math.PI) * -0.15;
    const y = homeY + Math.sin(t * 0.7) * 0.1 - Math.sin(k * Math.PI) * 0.4 + out * 7;
    const s = (wide ? 0.8 : 0.46) * (1 + 0.03 * pulse); pulse *= 0.9;
    rig.position.set(x, y, 0); rig.scale.setScalar(s);
    rig.rotation.set(0.18 + my * 0.25 + Math.sin(t * 0.5) * 0.04 + k * 0.1, -0.35 + mx * 0.5 + Math.sin(t * 0.3) * 0.1 + k * 0.5, 0);
    ring.rotation.z = t * 0.5; ring2.rotation.z = -t * 0.35;
    // how much of the loan sits in each pool: A empties, B fills, and the ring turns green once the checks pass
    const idle = 0.22 * (1 - k);
    const fill = Math.max(moved, idle * 0);
    coreA.scale.setScalar(Math.max(0.05, 1 - fill * 0.95)); coreB.scale.setScalar(0.35 + 0.65 * fill);
    ringMat.emissive.copy(GREEN).multiplyScalar(done * 0.55); ringMat.color.set("#BBB0EF").lerp(GREEN, done * 0.6);
    // tokens: always a light stream, thicker while the move is in progress, stopped when it is done
    const density = (0.3 + 0.7 * Math.sin(moved * Math.PI)) * (1 - done);
    for (let i = 0; i < N; i++) {
      const p = seed[i], u = (t * 0.16 + p.ph) % 1, vis = i / N < density ? 1 : 0;
      const px = -X + 0.6 + u * (2 * X - 1.2), env = Math.sin(u * Math.PI), pinch = 1 - 0.8 * Math.exp(-Math.pow((px) * 1.8, 2));
      v3.set(px, Math.sin(p.a + t) * p.r * env * pinch + Math.sin(u * Math.PI) * 0.25, Math.cos(p.a + t) * p.r * env * pinch);
      sv.setScalar(vis * (0.4 + env)); m4.compose(v3, qt, sv); tokens.setMatrixAt(i, m4);
    }
    tokens.instanceMatrix.needsUpdate = true;
    shadow.position.set(x, y - 1.7 * s, -1); (shadow.material as THREE.MeshBasicMaterial).opacity = (1 - out) * 0.9; shadow.scale.setScalar(s);
    canvas.style.opacity = leave >= 1 ? "0" : "1";
    camera.position.x += (mx * 0.6 - camera.position.x) * 0.05; camera.position.y += (-my * 0.4 - camera.position.y) * 0.05; camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onMove); removeEventListener("resize", layout);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      pmrem.dispose(); renderer.dispose();
    },
  };
}
