import * as THREE from "three";

export interface CatTextureSet {
  furNormal: THREE.CanvasTexture;
  furRoughness: THREE.CanvasTexture;
  headLight: THREE.CanvasTexture;
  bodyLight: THREE.CanvasTexture;
  tailLight: THREE.CanvasTexture;
  armLight: THREE.CanvasTexture;
  earOuterLight: THREE.CanvasTexture;
  iris: THREE.CanvasTexture;
  shadow: THREE.CanvasTexture;
  dispose: () => void;
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return [c, ctx];
}

/** Generate seamless fine silky fur normal + roughness maps. */
function buildFurDetailMaps(): { normal: THREE.CanvasTexture; roughness: THREE.CanvasTexture } {
  const size = 256;
  const [hc, hctx] = makeCanvas(size, size);
  const rand = seeded(4099);

  hctx.fillStyle = "#808080";
  hctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 4000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 8 + rand() * 14;
    const sway = (rand() - 0.5) * 3.2;
    const lum = Math.floor(94 + rand() * 108);
    const alpha = 0.16 + rand() * 0.2;
    hctx.strokeStyle = `rgba(${lum},${lum},${lum},${alpha})`;
    hctx.lineWidth = 0.9 + rand() * 1.2;
    hctx.lineCap = "round";

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -20 || x + ox > size + 20 || y + oy < -20 || y + oy > size + 20) continue;
        hctx.beginPath();
        hctx.moveTo(x + ox, y + oy);
        hctx.quadraticCurveTo(x + ox + sway * 0.5, y + oy + len * 0.55, x + ox + sway, y + oy + len);
        hctx.stroke();
      }
    }
  }

  const hData = hctx.getImageData(0, 0, size, size).data;
  const [nc, nctx] = makeCanvas(size, size);
  const nImg = nctx.createImageData(size, size);
  const [rc, rctx] = makeCanvas(size, size);
  const rImg = rctx.createImageData(size, size);

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return hData[(wy * size + wx) * 4] / 255;
  };

  const strength = 1.45;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const u = sample(x, y - 1);
      const d = sample(x, y + 1);
      let nx = (l - r) * strength;
      let ny = (u - d) * strength;
      const nz = 1.0;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      const nzN = nz * inv;

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.floor((nx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.floor((ny * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.floor((nzN * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      // Silky soft Aristocats fur roughness between 0.72 and 0.88
      const h = sample(x, y);
      const roughVal = Math.floor((0.72 + (1 - h) * 0.16) * 255);
      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const normal = new THREE.CanvasTexture(nc);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(3, 3);

  const roughness = new THREE.CanvasTexture(rc);
  roughness.wrapS = roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(3, 3);

  return { normal, roughness };
}

function paintSilkyFur(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  topHex: string,
  midHex: string,
  botHex: string
) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, topHex);
  g.addColorStop(0.55, midHex);
  g.addColorStop(1, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const rand = seeded(seed);
  const count = Math.floor((w * h) / 90);
  ctx.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 6 + rand() * 14;
    const ang = Math.PI * 0.5 + (rand() - 0.5) * 0.45;
    ctx.strokeStyle =
      rand() > 0.45 ? `rgba(255,255,255,${0.08 + rand() * 0.08})` : `rgba(196,184,204,${0.04 + rand() * 0.05})`;
    ctx.lineWidth = 0.8 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
}

/** Graceful porcelain cream-white fur matching the Aristocats Duchess reference (with faint lavender-lilac shading). */
function buildHeadLight(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  paintSilkyFur(ctx, w, h, 313, "#f1edf2", "#f9f6fa", "#ece5ee");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildBodyLight(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  paintSilkyFur(ctx, w, h, 881, "#f2edf3", "#fbf8fc", "#eae3ec");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildTailLight(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  paintSilkyFur(ctx, w, h, 227, "#f7f3f8", "#f3eef4", "#ebe4ed");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildArmLight(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  paintSilkyFur(ctx, w, h, 619, "#f1ebf3", "#f9f6fa", "#fcfafc");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildEarOuterLight(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  paintSilkyFur(ctx, w, h, 907, "#ede7ef", "#f5f0f6", "#f8f4f9");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Classic Aristocats Duchess eye texture:
 * Soft luminous sky-cerulean blue iris (#72bad2 -> #9ed9e8) filling the almond oval with
 * clean warm white sclera edges and subtle delicate upper-lid shade!
 */
function buildDuchessIris(): THREE.CanvasTexture {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.41;

  // Soft ivory-white sclera corners
  const scleraGrad = ctx.createRadialGradient(cx, cy, size * 0.25, cx, cy, size * 0.56);
  scleraGrad.addColorStop(0, "#fdfefe");
  scleraGrad.addColorStop(0.75, "#f5f7f9");
  scleraGrad.addColorStop(1, "#cfd7e0");
  ctx.fillStyle = scleraGrad;
  ctx.fillRect(0, 0, size, size);

  // Thin deep slate-charcoal iris outline (classic hand-drawn ink edge!)
  ctx.fillStyle = "#1d2730";
  ctx.beginPath();
  ctx.arc(cx, cy + 4, R * 1.05, 0, Math.PI * 2);
  ctx.fill();

  // Iconic Aristocats soft sky-cerulean blue iris!
  const irisGrad = ctx.createLinearGradient(cx, cy - R, cx, cy + R);
  irisGrad.addColorStop(0.0, "#4c8fa8");
  irisGrad.addColorStop(0.35, "#6fb9d0");
  irisGrad.addColorStop(0.72, "#8fd1e3");
  irisGrad.addColorStop(1.0, "#b4e5f0");
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy + 4, R, 0, Math.PI * 2);
  ctx.fill();

  // Very subtle soft painterly radial variation
  ctx.save();
  ctx.translate(cx, cy + 4);
  const rand = seeded(2121);
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2;
    ctx.strokeStyle = rand() > 0.5 ? "rgba(235,250,255,0.16)" : "rgba(44,88,108,0.14)";
    ctx.lineWidth = 2.8 + rand() * 2.2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * 0.42, Math.sin(a) * R * 0.42);
    ctx.lineTo(Math.cos(a) * R * 0.96, Math.sin(a) * R * 0.96);
    ctx.stroke();
  }
  ctx.restore();

  // Soft natural upper-lid shadow
  const topShade = ctx.createLinearGradient(0, 0, 0, size * 0.44);
  topShade.addColorStop(0, "rgba(20, 32, 42, 0.34)");
  topShade.addColorStop(1, "rgba(20, 32, 42, 0)");
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, size, size * 0.44);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildContactShadow(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(0,0,0,0.40)");
  g.addColorStop(0.55, "rgba(0,0,0,0.14)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

export function createCatTextures(): CatTextureSet {
  const { normal, roughness } = buildFurDetailMaps();
  const headLight = buildHeadLight();
  const bodyLight = buildBodyLight();
  const tailLight = buildTailLight();
  const armLight = buildArmLight();
  const earOuterLight = buildEarOuterLight();
  const iris = buildDuchessIris();
  const shadow = buildContactShadow();

  return {
    furNormal: normal,
    furRoughness: roughness,
    headLight,
    bodyLight,
    tailLight,
    armLight,
    earOuterLight,
    iris,
    shadow,
    dispose() {
      normal.dispose();
      roughness.dispose();
      headLight.dispose();
      bodyLight.dispose();
      tailLight.dispose();
      armLight.dispose();
      earOuterLight.dispose();
      iris.dispose();
      shadow.dispose();
    },
  };
}
