// The one-transaction move as a 3D scene, driven by the section's scroll timeline:
// two pools with glass tanks (USDC owed, XLM locked), the router's rings between them, and the real coins flying.
// The numbers stay in the HTML cards beside it; this draws only what moves. Transparent, so the panel colour shows through.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { smooth, win } from "./shared-state";

/** t: timeline time (0..4.65). The four flows and four tank levels are 0..1. */
export interface MoveState { t: number; borrow: number; repay: number; out: number; inn: number; aDebt: number; aColl: number; bDebt: number; bColl: number }
export interface MoveScene { set: (s: MoveState) => void; dispose: () => void }

const out3 = (t: number) => 1 - Math.pow(1 - t, 3);
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const USDC = "#2775ca", XLM = "#6a5ce0", GREEN = "#2fae74";

export function initMove(host: HTMLElement, canvas: HTMLCanvasElement, fonts: { sans: string; mono: string }): MoveScene | null {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" }); }
  catch { return null; } // no WebGL: the two pool cards still tell the story in numbers
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 120);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a8fd0, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(-6, 9, 8); scene.add(key);
  const back = new THREE.DirectionalLight(0xc9bcff, 0.9); back.position.set(7, 3, -6); scene.add(back);

  const textures: THREE.Texture[] = [];
  const paint = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void = () => {}) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; textures.push(tex);
    draw(g);
    return { g, tex };
  };
  const metal = (color: string, roughness = 0.25) => new THREE.MeshStandardMaterial({ color, metalness: 1, roughness });
  const ceramic = (color: string) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  const add = <T extends THREE.Object3D>(o: T, into: THREE.Object3D, x = 0, y = 0, z = 0) => { o.position.set(x, y, z); into.add(o); return o; };
  const shade = paint(256, 256, (g) => { const r = g.createRadialGradient(128, 128, 0, 128, 128, 128); r.addColorStop(0, "rgba(48,36,110,.42)"); r.addColorStop(1, "rgba(48,36,110,0)"); g.fillStyle = r; g.fillRect(0, 0, 256, 256); }).tex;
  const shadow = (into: THREE.Object3D, w: number, y: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.7), new THREE.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; add(m, into, 0, y, 0); return m; };

  // ----- coins: the real logos, a plain coloured disc until they arrive (or if they cannot) -----
  const images: Record<"USDC" | "XLM", HTMLImageElement> = { USDC: new Image(), XLM: new Image() };
  const faces = (["USDC", "XLM"] as const).map((sym) => {
    const face = paint(256, 256);
    const draw = () => {
      const g = face.g, img = images[sym];
      g.fillStyle = sym === "USDC" ? USDC : "#14121c"; g.fillRect(0, 0, 256, 256);
      if (img.complete && img.naturalWidth) g.drawImage(img, 0, 0, 256, 256);
      else { g.fillStyle = "#fff"; g.font = "700 72px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(sym, 128, 132); }
      face.tex.needsUpdate = true;
    };
    draw();
    images[sym].crossOrigin = "anonymous"; images[sym].onload = () => { if (!gone) { draw(); render(); } };
    return face.tex;
  });
  let gone = false;
  fetch("/api/coin-logos").then((r) => r.json()).then((l: Record<string, string>) => { if (gone) return; if (l.USDC) images.USDC.src = l.USDC; if (l.XLM) images.XLM.src = l.XLM; }).catch(() => {});
  const coinGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.12, 40); coinGeo.rotateX(Math.PI / 2); coinGeo.rotateZ(Math.PI / 2); // logo upright on the near face
  const coinMats = (i: number) => { const f = () => new THREE.MeshBasicMaterial({ map: faces[i], toneMapped: false }); return [metal(i ? "#8d88a6" : "#1d5c9f", 0.35), f(), f()]; };

  // ----- the two pools -----
  const TUBE = 4.3, FLOOR = -2.9;
  const bubbleGeo = new THREE.SphereGeometry(0.07, 10, 8), bubbleMat = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.75, depthWrite: false });
  const pool = (name: string, band: string) => {
    const g = new THREE.Group(); scene.add(g);
    shadow(g, 7, FLOOR - 0.34);
    add(new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.4, 0.55, 64), ceramic("#f7f5fd")), g, 0, FLOOR);
    add(new THREE.Mesh(new THREE.CylinderGeometry(2.42, 2.42, 0.13, 64), ceramic(band)), g, 0, FLOOR - 0.26);
    const rim = add(new THREE.Mesh(new THREE.TorusGeometry(2.14, 0.045, 10, 90), new THREE.MeshStandardMaterial({ color: band, emissive: band, emissiveIntensity: 0.4, roughness: 0.3 })), g, 0, FLOOR + 0.29);
    rim.rotation.x = Math.PI / 2;
    const plate = paint(384, 96, (c) => { c.fillStyle = band; c.beginPath(); c.roundRect(6, 6, 372, 84, 42); c.fill(); c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle"; c.font = `700 46px ${fonts.sans}`; c.fillText(name, 192, 50); });
    add(new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.475), new THREE.MeshBasicMaterial({ map: plate.tex, transparent: true, toneMapped: false })), g, 0, FLOOR - 0.02, 2.43);
    const tanks = [USDC, XLM].map((color, k) => {
      const x = k ? 0.98 : -0.98, base = FLOOR + 0.28;
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.86, 0.2, 40), metal("#d9d6e8", 0.3)), g, x, base + 0.08);
      const liquid = add(new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.66, 1, 40), new THREE.MeshPhysicalMaterial({ color, roughness: 0.18, clearcoat: 1, emissive: color, emissiveIntensity: 0.22 })), g, x, base);
      const top = add(new THREE.Mesh(new THREE.CircleGeometry(0.66, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.45), toneMapped: false })), g, x, base);
      top.rotation.x = -Math.PI / 2;
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, TUBE, 40, 1, true), new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide })), g, x, base + TUBE / 2);
      const shine = add(new THREE.Mesh(new THREE.PlaneGeometry(0.1, TUBE - 0.4), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.55, depthWrite: false })), g, x - 0.46, base + TUBE / 2, 0.62);
      shine.renderOrder = 2;
      const lip = add(new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.06, 10, 48), metal("#c9c5da")), g, x, base + TUBE); lip.rotation.x = Math.PI / 2;
      const medal = add(new THREE.Mesh(coinGeo, coinMats(k)), g, x, base + TUBE + 0.75); medal.scale.setScalar(1.05);
      const bubbles = Array.from({ length: 7 }, () => add(new THREE.Mesh(bubbleGeo, bubbleMat), g, x, base));
      return { x, base, liquid, top, medal, bubbles };
    });
    return { g, rim, tanks };
  };
  const A = pool("POOL A", "#2c2842"), B = pool("POOL B", "#6a5ce0");

  // ----- the router: two rings round a core, and nothing ever crosses the mark on it -----
  const router = new THREE.Group(); scene.add(router);
  const under = shadow(scene, 6, FLOOR - 0.34);
  const ringMats = [metal("#b9b1ee", 0.18), metal("#e7e3f7", 0.22)];
  const rings = [[2.15, 0.17], [1.72, 0.09]].map(([r, w], i) => add(new THREE.Mesh(new THREE.TorusGeometry(r, w, 20, 120), ringMats[i]), router));
  const ticks = Array.from({ length: 36 }, (_, i) => { const m = add(new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.22, 0.06, 2, 0.02), metal("#8d86c9", 0.4)), rings[0], Math.cos((i / 36) * Math.PI * 2) * 2.45, Math.sin((i / 36) * Math.PI * 2) * 2.45); m.rotation.z = (i / 36) * Math.PI * 2 - Math.PI / 2; return m; });
  const core = add(new THREE.Group(), router);
  add(new THREE.Mesh(new RoundedBoxGeometry(1.5, 1.5, 0.45, 5, 0.22), ceramic("#4b3fc0")), core);
  const markTex = paint(256, 256, (g) => {
    g.strokeStyle = "#fff"; g.lineWidth = 22; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(58, 96); g.lineTo(192, 96); g.moveTo(154, 58); g.lineTo(194, 96); g.lineTo(154, 134); g.stroke();
    g.beginPath(); g.moveTo(198, 164); g.lineTo(64, 164); g.moveTo(102, 126); g.lineTo(62, 164); g.lineTo(102, 202); g.stroke();
  }).tex;
  add(new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), new THREE.MeshBasicMaterial({ map: markTex, transparent: true, toneMapped: false })), core, 0, 0, 0.24);
  const label = paint(384, 96, (c) => { c.fillStyle = "rgba(255,255,255,.92)"; c.beginPath(); c.roundRect(48, 14, 288, 68, 34); c.fill(); c.fillStyle = "#3a3650"; c.textAlign = "center"; c.textBaseline = "middle"; c.font = `600 34px ${fonts.mono}`; c.fillText("ROUTER", 192, 50); });
  add(new THREE.Sprite(new THREE.SpriteMaterial({ map: label.tex, depthWrite: false, toneMapped: false })), router, 0, -2.9, 0.6).scale.set(2.6, 0.65, 1);
  // the check that draws itself once everything has passed, and the wave it sends out
  const tickCurve = new THREE.CurvePath<THREE.Vector3>();
  tickCurve.add(new THREE.LineCurve3(new THREE.Vector3(-0.85, 0.05, 0), new THREE.Vector3(-0.25, -0.55, 0)));
  tickCurve.add(new THREE.LineCurve3(new THREE.Vector3(-0.25, -0.55, 0), new THREE.Vector3(0.95, 0.7, 0)));
  const check = add(new THREE.Mesh(new THREE.TubeGeometry(tickCurve, 80, 0.17, 14), new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.55, roughness: 0.3 })), router, 0, 0, 0.75);
  const checkCount = check.geometry.index!.count;
  const wave = add(new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96), new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })), router);

  // ----- the four flights: a ribbon that draws itself and a string of coins along it -----
  const PER = 9, GAP = 0.075, SPAN = 1.65; // coins in a string, the space between them, and how far one flow runs
  const flights = [USDC, USDC, XLM, XLM].map((color) => {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
    const ribbon = new THREE.Mesh(new THREE.BufferGeometry(), mat); ribbon.frustumCulled = false; scene.add(ribbon);
    return { ribbon, mat, curve: new THREE.CubicBezierCurve3() };
  });
  const streams = [0, 1].map((k) => { const m = new THREE.InstancedMesh(coinGeo, coinMats(k), PER * 3); m.frustumCulled = false; scene.add(m); return m; });

  // ----- layout: the pools stand clear of the HTML cards, the router between them -----
  let narrow = false, width = 20, coinSize = 1;
  const DIST = 5 / Math.tan(THREE.MathUtils.degToRad(15)); // 10 world units fill the height
  const layout = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    narrow = w < 700; width = 10 * camera.aspect;
    const x = narrow ? width * 0.3 : width * 0.205, s = Math.min(narrow ? 1 : 1.14, width / (narrow ? 17 : 25)), y = narrow ? 1.7 : 0.35;
    A.g.position.set(-x, y, 0); B.g.position.set(x, y, 0); A.g.scale.setScalar(s); B.g.scale.setScalar(s);
    router.position.set(0, y + (narrow ? 0.2 : 0.35) * s, 0); router.scale.setScalar(narrow ? s * 0.72 : s);
    under.position.set(0, y + (FLOOR - 0.34) * s, 0); under.scale.setScalar(s);
    coinSize = s * (narrow ? 0.95 : 0.9);
    // flights start and end at the mouths of the tanks
    const mouth = (p: ReturnType<typeof pool>, k: number) => new THREE.Vector3(p.g.position.x + p.tanks[k].x * s, y + (p.tanks[k].base + TUBE + 0.15) * s, 0);
    const hub = router.position.clone(); hub.z = -0.9; // behind the core: coins and lines dive under it, not across it
    const arc = (i: number, from: THREE.Vector3, to: THREE.Vector3, lift: number, depth: number) => {
      const c = flights[i].curve;
      c.v0.copy(from); c.v3.copy(to);
      c.v1.copy(from).lerp(to, 0.25); c.v1.y += lift * s; c.v1.z += depth * s;
      c.v2.copy(from).lerp(to, 0.75); c.v2.y += lift * s; c.v2.z += depth * s;
      flights[i].ribbon.geometry.dispose();
      flights[i].ribbon.geometry = new THREE.TubeGeometry(c, 90, 0.05 * s, 8);
    };
    arc(0, mouth(B, 0), hub, 2.6, 1.2);   // borrow: Pool B to the router
    arc(1, hub, mouth(A, 0), 2.6, 1.2);   // repay: router to Pool A
    arc(2, mouth(A, 1), hub, -2.4, 4);    // collateral out, swinging low and close
    arc(3, hub, mouth(B, 1), -2.4, 4);    // and into Pool B
    render();
  };

  // ----- one frame -----
  let st: MoveState = { t: 0, borrow: 0, repay: 0, out: 0, inn: 0, aDebt: 1, aColl: 1, bDebt: 0, bColl: 0 };
  let time = 0, spin = 0, mx = 0, my = 0;
  const onMove = (e: PointerEvent) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; };
  addEventListener("pointermove", onMove);
  const M = new THREE.Object3D(), V = new THREE.Vector3();

  function render() {
    const { t } = st;
    const passed = smooth(win(t, 3.15, 3.55));
    const busy = [st.borrow, st.repay, st.out, st.inn].some((p) => p > 0 && p < 1);
    // tanks: level, a moving surface, bubbles while the level is changing, the coin over each
    const levels = [[st.aDebt, st.aColl], [st.bDebt, st.bColl]], moving = [[st.repay > 0 && st.repay < 1, st.out > 0 && st.out < 1], [t > 2.95 && t < 3.5, st.inn > 0 && st.inn < 1]];
    [A, B].forEach((p, i) => p.tanks.forEach((tank, k) => {
      const v = levels[i][k], h = Math.max(0.001, v * (TUBE - 0.55));
      tank.liquid.visible = tank.top.visible = v > 0.004;
      tank.liquid.scale.y = h; tank.liquid.position.y = tank.base + 0.18 + h / 2;
      tank.top.position.y = tank.base + 0.19 + h + Math.sin(time * 3 + i * 2 + k) * 0.015;
      tank.medal.position.y = tank.base + TUBE + 0.75 + Math.sin(time * 1.6 + i + k * 2) * 0.1;
      tank.medal.rotation.y = Math.sin(time * 1.1 + i * 3 + k) * 0.55;
      tank.bubbles.forEach((b, n) => {
        const u = (time * (moving[i][k] ? 1.1 : 0.25) + hash(n + i * 7 + k * 13)) % 1;
        b.visible = v > 0.05 && (moving[i][k] || n < 2);
        b.position.set(tank.x + (hash(n * 3 + k) - 0.5) * 0.9, tank.base + 0.2 + u * h, 0.45 + hash(n * 5 + i) * 0.25);
        b.scale.setScalar(0.5 + hash(n + 40) * 0.8);
      });
    }));
    B.rim.material.emissive.set(passed > 0.5 ? GREEN : "#6a5ce0"); B.rim.material.color.set(passed > 0.5 ? GREEN : "#6a5ce0");

    // router: the rings turn like a gyroscope while money moves, then lock flat and turn green
    const loose = 1 - passed;
    rings[0].rotation.set(Math.sin(spin * 0.5) * 0.28 * loose, Math.sin(spin * 0.35) * 0.45 * loose, -spin * 0.25);
    rings[1].rotation.set(Math.sin(spin * 1.1) * 0.55 * loose, Math.sin(spin * 0.7) * 0.45 * loose, 0); // tilts, but never far enough to pass over the core
    ringMats[0].color.set("#b9b1ee").lerp(new THREE.Color(GREEN), passed);
    (core.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>).material.color.set("#4b3fc0").lerp(new THREE.Color("#1f9a63"), passed);
    core.rotation.y = Math.sin(time * 0.7) * 0.22 * loose + mx * 0.3;
    core.scale.setScalar(1 + (busy ? Math.sin(time * 9) * 0.035 : 0));
    core.children[1].visible = passed < 0.5;
    check.visible = passed > 0.02; check.geometry.setDrawRange(0, Math.floor((checkCount * out3(win(t, 3.3, 3.7))) / 3) * 3);
    const u = win(t, 3.45, 4.2); wave.visible = u > 0 && u < 1; wave.scale.setScalar(2 + out3(u) * 5); wave.material.opacity = (1 - u) * 0.8;

    // the flights
    const prog = [st.borrow, st.repay, st.out, st.inn];
    const fade = 1 - smooth(win(t, 3.5, 3.85));
    flights.forEach((f, i) => {
      const p = Math.min(1, prog[i] * 1.25);
      f.ribbon.visible = p > 0.001 && fade > 0;
      f.ribbon.geometry.setDrawRange(0, Math.floor(p * 90) * 8 * 6);
      f.mat.opacity = 0.55 * fade;
    });
    streams.forEach((mesh, k) => {
      const from = prog[k * 2], to = prog[k * 2 + 1];
      let n = 0;
      const put = (pos: THREE.Vector3, size: number, i: number, tumble: number) => {
        M.position.copy(pos); M.scale.setScalar(Math.max(0, size) * coinSize);
        M.rotation.set(Math.sin(time * 3 + i + tumble) * 0.45, Math.sin(time * 2.4 + i * 0.7 + tumble * 7) * 0.8, Math.sin(i * 2.3) * 0.3);
        M.updateMatrix(); mesh.setMatrixAt(n++, M.matrix);
      };
      [from, to].forEach((p, leg) => {
        for (let i = 0; i < PER; i++) {
          const u = p * SPAN - i * GAP;
          if (u > 0 && u < 1) put(flights[k * 2 + leg].curve.getPoint(smooth(u), V), Math.min(1, u * 7, (1 - u) * 7) * (0.75 + hash(i + k) * 0.45), i, u * 6);
          else put(V.set(0, 0, 0), 0, i, 0);
        }
      });
      // what has arrived at the router and not yet left orbits inside it
      for (let i = 0; i < PER; i++) {
        const held = win(from * SPAN - i * GAP, 0.85, 1) * (1 - win(to * SPAN - i * GAP, 0, 0.15));
        const a = (i / PER) * Math.PI * 2 + spin * 1.3 + k * Math.PI;
        V.copy(router.position); V.x += Math.cos(a) * 1.75 * router.scale.x; V.y += Math.sin(a) * 1.75 * router.scale.x; V.z += 0.5 + Math.sin(a * 2) * 0.4;
        put(V, held * 0.62, i, a);
      }
      mesh.instanceMatrix.needsUpdate = true;
    });

    // the camera drifts across the scene as the steps go by
    const yaw = (smooth(win(t, 0, 4)) - 0.5) * 0.22 + mx * 0.08, high = 0.2 - my * 0.05 + Math.sin(win(t, 0, 4) * Math.PI) * 0.05;
    const d = DIST * (1 - 0.045 * Math.sin(win(t, 3.1, 4) * Math.PI));
    camera.position.set(Math.sin(yaw) * Math.cos(high) * d, Math.sin(high) * d, Math.cos(yaw) * Math.cos(high) * d);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  const clock = new THREE.Clock();
  const ro = new ResizeObserver(layout); ro.observe(host); layout();
  renderer.compile(scene, camera);
  const io = new IntersectionObserver(([e]) => {
    clock.getDelta();
    renderer.setAnimationLoop(e.isIntersecting ? () => {
      const dt = Math.min(0.05, clock.getDelta()); time += dt;
      spin += dt * ([st.borrow, st.repay, st.out, st.inn].some((p) => p > 0 && p < 1) ? 1.9 : 0.6);
      render();
    } : null);
  });
  io.observe(host);

  return {
    set(v) { st = v; },
    dispose() {
      gone = true; renderer.setAnimationLoop(null); io.disconnect(); ro.disconnect(); removeEventListener("pointermove", onMove);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
      ticks.length = 0; textures.forEach((x) => x.dispose()); scene.environment?.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
