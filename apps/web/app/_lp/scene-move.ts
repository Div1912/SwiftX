// The one-transaction move as a 3D scene, driven by the section's scroll timeline:
// two pools with glass tanks (USDC owed, XLM locked), the router machine between them, and the real coins flying.
// Coins the router is holding stack up on top of it; when every check passes, a lid drops and seals it.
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
  const coinMats = (i: number) => { const f = () => new THREE.MeshBasicMaterial({ map: faces[i], toneMapped: false }); return [new THREE.MeshBasicMaterial({ color: i ? "#b9b4d0" : "#4a97e8", toneMapped: false }), f(), f()]; };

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

  // ----- the router: a six-sided machine with a screen, standing on the same floor as the pools -----
  const router = new THREE.Group(); scene.add(router);
  const under = shadow(scene, 6, FLOOR - 0.34);
  /** A six-sided slab with one face to the front. */
  const hex = (r: number, h: number, mat: THREE.Material, y: number, into: THREE.Object3D = router, edge?: string) => {
    const geo = new THREE.CylinderGeometry(r, r, h, 6); geo.rotateY(Math.PI / 6);
    const m = add(new THREE.Mesh(geo, mat), into, 0, y);
    if (edge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: edge, toneMapped: false })));
    return m;
  };
  const flat = (color: string, metalness = 0.55, roughness = 0.32) => new THREE.MeshStandardMaterial({ color, metalness, roughness, flatShading: true });
  hex(2.05, 0.3, flat("#f2effb", 0.05, 0.4), 0.15);
  hex(2.12, 0.1, flat("#6a5ce0", 0.3), 0.05);
  hex(1.72, 0.2, flat("#c9c5da", 1, 0.3), 0.4);
  const body = hex(1.55, 2.4, flat("#2b2560"), 1.7, router, "#8f85e8");
  const collar = hex(1.72, 0.3, flat("#d9d6e8", 1, 0.26), 3.05);
  hex(1.25, 0.08, flat("#17142f", 0.3, 0.5), 3.23); // the tray the coins stack on
  // the screen: what the router is doing right now
  const screen = paint(448, 640);
  add(new THREE.Mesh(new RoundedBoxGeometry(1.44, 2.02, 0.12, 4, 0.06), flat("#0c0a1d", 0.4, 0.3)), router, 0, 1.7, 1.33);
  add(new THREE.Mesh(new THREE.PlaneGeometry(1.32, 1.886), new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false })), router, 0, 1.7, 1.4);
  let shown = "";
  const drawScreen = (step: number, sealed: boolean) => {
    const id = sealed ? "sealed" : String(step);
    if (id === shown) return;
    shown = id;
    const g = screen.g;
    const bg = g.createLinearGradient(0, 0, 0, 640); bg.addColorStop(0, sealed ? "#0f5a3c" : "#2a2270"); bg.addColorStop(1, sealed ? "#07301f" : "#120e33");
    g.fillStyle = bg; g.fillRect(0, 0, 448, 640);
    g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillStyle = sealed ? "#a8ecc9" : "#b6adf5";
    g.font = `600 34px ${fonts.mono}`; g.fillText("ROUTER", 224, 74);
    g.strokeStyle = "#ffffff"; g.lineWidth = 26; g.lineCap = "round"; g.lineJoin = "round";
    if (sealed) { // a closed padlock
      g.beginPath(); g.arc(224, 228, 62, Math.PI, 0); g.lineTo(286, 282); g.moveTo(162, 228); g.lineTo(162, 282); g.stroke();
      g.fillStyle = "#ffffff"; g.beginPath(); g.roundRect(124, 270, 200, 148, 30); g.fill();
      g.fillStyle = "#0f5a3c"; g.beginPath(); g.arc(224, 332, 22, 0, Math.PI * 2); g.fill(); g.fillRect(214, 340, 20, 40);
    } else { // the SWITCH arrows
      g.beginPath(); g.moveTo(108, 250); g.lineTo(332, 250); g.moveTo(276, 194); g.lineTo(334, 250); g.lineTo(276, 306); g.stroke();
      g.beginPath(); g.moveTo(340, 368); g.lineTo(116, 368); g.moveTo(172, 312); g.lineTo(114, 368); g.lineTo(172, 424); g.stroke();
    }
    g.fillStyle = "#ffffff"; g.font = `700 82px ${fonts.sans}`; g.fillText(sealed ? "SEALED" : ["BORROW", "REPAY", "MOVE", "VERIFY"][step], 224, 516);
    for (let i = 0; i < 4; i++) { g.fillStyle = sealed ? "#7dffbd" : i <= step ? "#b6adf5" : "rgba(255,255,255,.18)"; g.beginPath(); g.roundRect(48 + i * 92, 560, 76, 18, 9); g.fill(); }
    screen.tex.needsUpdate = true;
  };
  drawScreen(0, false);
  // light bars on the two angled faces: they run upward while money is moving
  const bars = [-1, 1].flatMap((side) => Array.from({ length: 5 }, (_, i) => {
    const mat = new THREE.MeshBasicMaterial({ color: "#8f85e8", transparent: true, toneMapped: false });
    const m = add(new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.13, 0.05, 2, 0.02), mat), router, side * Math.sin(Math.PI / 3) * 1.36, 0.9 + i * 0.4, Math.cos(Math.PI / 3) * 1.36);
    m.rotation.y = (side * Math.PI) / 3;
    return { mat, i };
  }));
  // the lid that seals it once everything has passed
  const lid = add(new THREE.Group(), router);
  hex(1.72, 0.34, flat("#2b2560"), 0, lid, "#7dffbd");
  hex(1.2, 0.2, flat("#d9d6e8", 1, 0.26), 0.27, lid);
  hex(0.55, 0.3, flat("#2fae74", 0.4, 0.3), 0.52, lid);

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
    router.position.set(0, y + (FLOOR - 0.3) * s, 0); router.scale.setScalar(narrow ? s * 0.92 : s * 1.22); // the machine is the hero of this stage
    under.position.set(0, y + (FLOOR - 0.34) * s, 0); under.scale.setScalar(s);
    coinSize = s * (narrow ? 0.95 : 0.9);
    // flights start and end at the mouths of the tanks
    const mouth = (p: ReturnType<typeof pool>, k: number) => new THREE.Vector3(p.g.position.x + p.tanks[k].x * s, y + (p.tanks[k].base + TUBE + 0.15) * s, 0);
    const hub = new THREE.Vector3(0, router.position.y + 3.55 * router.scale.y, 0); // into the top, never across the screen
    const arc = (i: number, from: THREE.Vector3, to: THREE.Vector3, lift: number, depth: number) => {
      const c = flights[i].curve;
      c.v0.copy(from); c.v3.copy(to);
      c.v1.copy(from).lerp(to, 0.25); c.v1.y += lift * s; c.v1.z += depth * s;
      c.v2.copy(from).lerp(to, 0.75); c.v2.y += lift * s; c.v2.z += depth * s;
      flights[i].ribbon.geometry.dispose();
      flights[i].ribbon.geometry = new THREE.TubeGeometry(c, 90, 0.05 * s, 8);
    };
    arc(0, mouth(B, 0), hub, 2.5, 0.8);   // borrow: Pool B to the router
    arc(1, hub, mouth(A, 0), 2.5, 0.8);   // repay: router to Pool A
    arc(2, mouth(A, 1), hub, 1.2, 2.2);   // collateral out, lower and nearer
    arc(3, hub, mouth(B, 1), 1.2, 2.2);   // and into Pool B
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

    // router: the screen says the step, the bars run while money moves, the lid drops when it has all passed
    drawScreen(t >= 3 ? 3 : t >= 2 ? 2 : t >= 1 ? 1 : 0, passed > 0.6);
    bars.forEach(({ mat, i }) => {
      mat.color.set("#8f85e8").lerp(new THREE.Color("#4fe39c"), passed);
      mat.opacity = passed > 0.5 ? 1 : busy ? 0.25 + 0.75 * Math.max(0, Math.sin(time * 7 - i * 1.25)) : 0.35;
    });
    const fall = smooth(win(t, 3.2, 3.55)), thud = t > 3.55 && t < 3.85 ? Math.sin(win(t, 3.55, 3.85) * Math.PI * 3) * (1 - win(t, 3.55, 3.85)) : 0;
    lid.visible = fall > 0; lid.position.y = 3.37 + (1 - fall) * 1.7; lid.rotation.set((1 - fall) * 0.55, (1 - fall) * Math.PI * 0.66, 0); // tipped towards you while it falls, so it reads as a lid
    body.scale.y = 1 - thud * 0.04; collar.position.y = 3.05 - thud * 0.1;
    router.rotation.y = mx * 0.22 + Math.sin(time * 0.6) * 0.04 * (1 - passed);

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
      const put = (pos: THREE.Vector3, size: number, i: number, tumble: number, lying = false) => {
        const k3 = Math.max(0, size) * coinSize; M.position.copy(pos); M.scale.set(k3, k3, lying ? k3 * 0.55 : k3); // stacked coins are thin, so each one reads
        if (lying) M.rotation.set(-Math.PI / 2, 0, Math.sin(i * 2.3) * 0.5);
        else M.rotation.set(Math.sin(time * 3 + i + tumble) * 0.45, Math.sin(time * 2.4 + i * 0.7 + tumble * 7) * 0.8, Math.sin(i * 2.3) * 0.3);
        M.updateMatrix(); mesh.setMatrixAt(n++, M.matrix);
      };
      let held = 0;
      [from, to].forEach((p, leg) => {
        for (let i = 0; i < PER; i++) {
          const u = p * SPAN - i * GAP;
          if (u > 0 && u < 1) put(flights[k * 2 + leg].curve.getPoint(smooth(u), V), Math.min(1, u * 7, (1 - u) * 7) * (0.75 + hash(i + k) * 0.45), i, u * 6);
          else put(V.set(0, 0, 0), 0, i, 0);
        }
      });
      // what has arrived and not yet left again
      for (let i = 0; i < PER; i++) if (win(from * SPAN - i * GAP, 0.85, 1) > 0.5 && win(to * SPAN - i * GAP, 0, 0.15) < 0.5) held++;
      for (let i = 0; i < PER; i++) {
        V.set(router.position.x + Math.sin(i * 5.1) * 0.05, router.position.y + (3.34 + i * 0.15) * router.scale.y, router.position.z);
        put(V, i < held ? 1.5 * (router.scale.x / coinSize) : 0, i, 0, true);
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
      textures.forEach((x) => x.dispose()); scene.environment?.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
