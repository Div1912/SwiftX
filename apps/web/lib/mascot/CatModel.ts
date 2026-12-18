import * as THREE from "three";
import {
  attachDualCoatShader,
  type CatLightRig,
  type CatMaterialRegistry,
  type FurUniformHandle,
} from "./CatMaterialController";
import { createCatTextures, type CatTextureSet } from "./textures";

export interface CatEyeRig {
  group: THREE.Group;
  irisMesh: THREE.Mesh;
  pupil: THREE.Mesh;
  catchGroup: THREE.Group;
  upperLid: THREE.Group;
  lowerLid: THREE.Group;
  lash: THREE.Mesh;
  basePos: THREE.Vector3;
  side: -1 | 1;
}

export interface CatLegRig {
  name: "fl" | "fr" | "hl" | "hr";
  side: -1 | 1;
  isFront: boolean;
  hipPivot: THREE.Group;
  kneePivot: THREE.Group;
  pawPivot: THREE.Group;
  baseOffset: THREE.Vector3;
  upperLen: number;
  lowerLen: number;
}

export interface CatRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoGroup: THREE.Group;
  neckPivot: THREE.Group;
  headPivot: THREE.Group;
  leftEarPivot: THREE.Group;
  rightEarPivot: THREE.Group;
  leftEye: CatEyeRig;
  rightEye: CatEyeRig;
  leftBrowPivot: THREE.Group;
  rightBrowPivot: THREE.Group;
  mouthGroup: THREE.Group;
  mouthSmile: THREE.Group;
  mouthOpen: THREE.Mesh;
  whiskersLeft: THREE.Group;
  whiskersRight: THREE.Group;
  legs: {
    fl: CatLegRig;
    fr: CatLegRig;
    hl: CatLegRig;
    hr: CatLegRig;
  };
  tailJoints: THREE.Group[];
  shadowMesh: THREE.Mesh;
  materials: CatMaterialRegistry;
  textures: CatTextureSet;
  dispose: () => void;
}

/** Graceful Aristocats Duchess head shape: sleek slightly oval dome tapering gently toward the cheeks & snout. */
function buildHeadGeometry(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(0.40, 44, 36, -Math.PI / 2, Math.PI * 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Graceful aristocratic feline proportions (slightly wider at sweeping cheek level, narrower crown)
    x *= 1.12;
    y *= 0.94;
    z *= 0.96;

    const ny = y / 0.40;
    const nz = z / 0.40;
    if (ny > 0.25) {
      // Gently taper upper forehead gracefully between ears
      const t = (ny - 0.25) / 0.75;
      x *= 1 - t * 0.14;
    }
    if (ny < 0.05 && ny > -0.78) {
      const cheekFactor = Math.sin(((ny + 0.78) / 0.83) * Math.PI);
      const sideFactor = Math.min(1, Math.abs(x) / 0.28);
      const frontBoost = Math.max(0.25, nz * 0.65 + 0.45);
      x += Math.sign(x) * cheekFactor * sideFactor * frontBoost * 0.095;
      z += cheekFactor * Math.max(0, nz) * 0.04;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Front-facing curved eye dome with planar UV mapping (0..1 across +Z). */
function buildEyeDomeGeometry(radius: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.52);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / (radius * 2) + 0.5, pos.getY(i) / (radius * 2) + 0.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildOuterEarGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.195, 0.36, 22, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i) + 0.18;
    let z = pos.getZ(i) * 0.52;
    const t = Math.max(0, Math.min(1, y / 0.36));
    x *= 1 + Math.sin(t * Math.PI) * 0.05;
    if (t > 0.84) {
      y -= Math.pow((t - 0.84) / 0.16, 2) * 0.025;
    }
    z += Math.sin(t * Math.PI) * 0.022;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildInnerEarGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.132, 0.26, 16, 6);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i) + 0.13;
    let z = pos.getZ(i) * 0.32;
    const t = Math.max(0, Math.min(1, y / 0.26));
    if (t > 0.84) {
      y -= Math.pow((t - 0.84) / 0.16, 2) * 0.018;
    }
    z += Math.sin(t * Math.PI) * 0.016;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildCurvedWhisker(side: -1 | 1, yOffset: number, angle: number, length: number): THREE.TubeGeometry {
  const p0 = new THREE.Vector3(0, yOffset, 0);
  const p1 = new THREE.Vector3(side * length * 0.52, yOffset + angle * 0.032, -0.012);
  const p2 = new THREE.Vector3(side * length, yOffset + angle * 0.08 - 0.024, -0.068);
  const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
  // Ultra-delicate classic hand-drawn Disney ink whiskers!
  return new THREE.TubeGeometry(curve, 12, 0.0046, 6, false);
}

function buildSmileArc(side: -1 | 1): THREE.TubeGeometry {
  const p0 = new THREE.Vector3(0, 0.014, 0.012);
  const p1 = new THREE.Vector3(side * 0.034, -0.022, 0.008);
  const p2 = new THREE.Vector3(side * 0.076, -0.002, -0.010);
  const p3 = new THREE.Vector3(side * 0.098, 0.030, -0.026);
  const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
  return new THREE.TubeGeometry(curve, 16, 0.0095, 8, false);
}

function buildBrowArc(side: -1 | 1): THREE.TubeGeometry {
  // Thin, elegant high-arched Aristocats eyebrows!
  const p0 = new THREE.Vector3(side * -0.056, -0.006, 0.006);
  const p1 = new THREE.Vector3(side * -0.012, 0.028, 0.016);
  const p2 = new THREE.Vector3(side * 0.042, 0.022, 0.008);
  const p3 = new THREE.Vector3(side * 0.072, -0.014, -0.014);
  const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
  return new THREE.TubeGeometry(curve, 16, 0.0105, 8, false);
}

export function createCatLights(scene: THREE.Scene): CatLightRig {
  const ambient = new THREE.AmbientLight(0xffffff, 0.56);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xe0d8ec, 1.05);
  hemi.position.set(0, 5, 0);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfffcf5, 1.72);
  key.position.set(3.2, 4.4, 4.2);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xe4e0f8, 0.72);
  fill.position.set(-3.5, 1.6, 2.8);
  scene.add(fill);

  // Soft lavender / periwinkle rim lighting traces midnight-black fur contours in Dark Mode (lighting ONLY)
  const rimLeft = new THREE.DirectionalLight(0xffffff, 0.75);
  rimLeft.position.set(-3.4, 2.8, -2.5);
  scene.add(rimLeft);

  const rimRight = new THREE.DirectionalLight(0xffffff, 0.45);
  rimRight.position.set(3.2, 1.8, -2.8);
  scene.add(rimRight);

  const faceCatch = new THREE.PointLight(0xfff7fa, 0.34, 4.8, 1.8);
  faceCatch.position.set(0.25, 1.15, 2.3);
  scene.add(faceCatch);

  return { ambient, hemi, key, fill, rimLeft, rimRight, faceCatch };
}

export function buildCatRig(): CatRig {
  const textures = createCatTextures();
  const disposables: Array<{ dispose: () => void }> = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const furMaterials: THREE.MeshPhysicalMaterial[] = [];
  const furUniforms: FurUniformHandle[] = [];
  const whiteFurMaterials: THREE.MeshPhysicalMaterial[] = [];
  const upperLidMaterials: THREE.MeshPhysicalMaterial[] = [];
  const lowerLidMaterials: THREE.MeshPhysicalMaterial[] = [];

  const makeTexturedFurMat = (map: THREE.CanvasTexture, key: string) => {
    const mat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map,
        normalMap: textures.furNormal,
        normalScale: new THREE.Vector2(0.24, 0.24),
        roughnessMap: textures.furRoughness,
        roughness: 0.80,
        metalness: 0.0,
        sheen: 0.36,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xf6eff9),
      })
    );
    const h = attachDualCoatShader(mat, key, 0x0b0c11);
    furMaterials.push(mat);
    furUniforms.push(h);
    return mat;
  };

  const makeSolidWhiteFurMat = () => {
    const mat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xfaf6fb),
        normalMap: textures.furNormal,
        normalScale: new THREE.Vector2(0.22, 0.22),
        roughnessMap: textures.furRoughness,
        roughness: 0.80,
        metalness: 0.0,
        sheen: 0.38,
        sheenRoughness: 0.66,
        sheenColor: new THREE.Color(0xf9f3fb),
      })
    );
    whiteFurMaterials.push(mat);
    return mat;
  };

  const headMat = makeTexturedFurMat(textures.headLight, "head");
  const bodyMat = makeTexturedFurMat(textures.bodyLight, "body");
  const tailMat = makeTexturedFurMat(textures.tailLight, "tail");
  const armMat = makeTexturedFurMat(textures.armLight, "arm");
  const earOuterMat = makeTexturedFurMat(textures.earOuterLight, "ear");
  const whiteFurMat = makeSolidWhiteFurMat();

  // Soft dusty-lilac/rose inner ears matching Duchess in the reference!
  const innerEarMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xcab0bc),
      roughness: 0.72,
      sheen: 0.22,
      sheenColor: new THREE.Color(0xe6d4dc),
    })
  );

  // Classic muted burgundy-plum / rose triangular Disney nose!
  const noseMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x84444a),
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    })
  );

  const lashMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x16141a),
      roughness: 0.42,
    })
  );

  const browMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x1b1922),
      roughness: 0.65,
      sheen: 0.2,
      sheenColor: new THREE.Color(0x6e6a80),
    })
  );

  const mouthLineMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x281b20),
      roughness: 0.55,
    })
  );

  // Soft coral-pink inner mouth & tongue matching the joyful open smile in the reference!
  const mouthInnerMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xc8646e),
      roughness: 0.5,
    })
  );

  // Ultra-delicate dark ink whiskers (matches Duchess reference!)
  const whiskerMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x3a323c),
      roughness: 0.48,
    })
  );

  const pawPadMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xdca0ae),
      roughness: 0.45,
    })
  );

  // Signature Golden Collar & Gleaming Cream Pearls (always shines in both Light & Dark modes!)
  const collarGoldMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xd4962c),
      metalness: 0.72,
      roughness: 0.28,
      clearcoat: 0.6,
      clearcoatRoughness: 0.18,
    })
  );

  const collarPearlMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xfcf7eb),
      roughness: 0.14,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      emissive: new THREE.Color(0xfff4d6),
      emissiveIntensity: 0.12,
    })
  );

  const irisMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      map: textures.iris,
      emissive: new THREE.Color(0x6bb6cf),
      emissiveMap: textures.iris,
      emissiveIntensity: 0.08,
      roughness: 0.08,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    })
  );

  const pupilMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x11151a),
      roughness: 0.16,
    })
  );

  const catchlightMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));

  const shadowMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.shadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.36,
    })
  );

  // ── Root & Ground Shadow ─────────────────────────────────────────────────
  const root = new THREE.Group();

  const shadowMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.5, 1.0)), shadowMaterial);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.set(0, 0.004, 0.02);
  root.add(shadowMesh);

  // ── Slender Graceful Quadruped Spine / Torso ─────────────────────────────
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.44, 0);
  root.add(bodyPivot);

  const torsoGroup = new THREE.Group();
  bodyPivot.add(torsoGroup);

  const torsoGeo = trackGeo(new THREE.CapsuleGeometry(0.215, 0.46, 16, 28));
  torsoGeo.rotateX(Math.PI / 2);
  const torsoMesh = new THREE.Mesh(torsoGeo, bodyMat);
  torsoMesh.scale.set(0.96, 0.96, 1.04);
  torsoGroup.add(torsoMesh);

  const bellyGeo = trackGeo(new THREE.SphereGeometry(0.19, 22, 18));
  const bellyMesh = new THREE.Mesh(bellyGeo, whiteFurMat);
  bellyMesh.scale.set(0.9, 0.72, 1.48);
  bellyMesh.position.set(0, -0.08, 0.02);
  torsoGroup.add(bellyMesh);

  // Graceful sculpted chest ruff tuft (exact soft V-shape chest fluff!)
  const chestFluff = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.145, 0.28, 16)), whiteFurMat);
  chestFluff.rotation.x = Math.PI * 0.92;
  chestFluff.scale.set(1.12, 1.0, 0.56);
  chestFluff.position.set(0, 0.03, 0.34);
  torsoGroup.add(chestFluff);

  // ── 4 Independently Articulated 2-Segment Legs (FL, FR, HL, HR) ──────────
  const buildLeg = (
    name: "fl" | "fr" | "hl" | "hr",
    side: -1 | 1,
    isFront: boolean
  ): CatLegRig => {
    const baseOffset = new THREE.Vector3(
      side * (isFront ? 0.148 : 0.158),
      isFront ? -0.05 : -0.03,
      isFront ? 0.24 : -0.22
    );
    const upperLen = 0.205;
    const lowerLen = 0.195;

    const hipPivot = new THREE.Group();
    hipPivot.position.copy(baseOffset);
    bodyPivot.add(hipPivot);

    const upperGeo = trackGeo(
      new THREE.CapsuleGeometry(isFront ? 0.072 : 0.088, upperLen * 0.8, 8, 16)
    );
    const upperMesh = new THREE.Mesh(upperGeo, armMat);
    upperMesh.position.set(0, -upperLen * 0.5, 0);
    if (!isFront) upperMesh.scale.set(1.0, 1.0, 1.15);
    hipPivot.add(upperMesh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -upperLen, 0);
    hipPivot.add(kneePivot);

    const lowerGeo = trackGeo(new THREE.CapsuleGeometry(0.058, lowerLen * 0.74, 8, 14));
    const lowerMesh = new THREE.Mesh(lowerGeo, whiteFurMat);
    lowerMesh.position.set(0, -lowerLen * 0.5, 0);
    kneePivot.add(lowerMesh);

    const pawPivot = new THREE.Group();
    pawPivot.position.set(0, -lowerLen, 0.015);
    kneePivot.add(pawPivot);

    const pawMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.078, 18, 14)), whiteFurMat);
    pawMesh.scale.set(0.95, 0.58, 1.28);
    pawMesh.position.set(0, -0.01, 0.03);
    pawPivot.add(pawMesh);

    const pad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.028, 10, 8)), pawPadMaterial);
    pad.scale.set(1.1, 0.35, 0.9);
    pad.position.set(0, -0.048, 0.032);
    pawPivot.add(pad);

    const toeGeo = trackGeo(new THREE.SphereGeometry(0.014, 8, 6));
    for (const [tx, tz] of [
      [-0.03, 0.066],
      [0, 0.076],
      [0.03, 0.066],
    ]) {
      const toe = new THREE.Mesh(toeGeo, pawPadMaterial);
      toe.scale.set(1, 0.45, 1);
      toe.position.set(tx, -0.044, tz);
      pawPivot.add(toe);
    }

    return { name, side, isFront, hipPivot, kneePivot, pawPivot, baseOffset, upperLen, lowerLen };
  };

  const legs = {
    fl: buildLeg("fl", 1, true),
    fr: buildLeg("fr", -1, true),
    hl: buildLeg("hl", 1, false),
    hr: buildLeg("hr", -1, false),
  };

  // ── Multi-Joint Fluffy Graceful Tail (5 chained pivot segments) ──────────
  const tailJoints: THREE.Group[] = [];
  const segCount = 5;
  let parentTail: THREE.Object3D = bodyPivot;
  const segGeo = trackGeo(new THREE.CapsuleGeometry(0.068, 0.165, 10, 14));

  for (let i = 0; i < segCount; i++) {
    const joint = new THREE.Group();
    if (i === 0) {
      joint.position.set(0, 0.08, -0.37);
      joint.rotation.set(-0.85, 0, 0);
    } else {
      joint.position.set(0, 0.18, 0);
    }
    const t = i / (segCount - 1);
    const radiusScale = 0.88 + Math.sin(t * Math.PI * 0.85) * 0.28;

    const segMesh = new THREE.Mesh(segGeo, tailMat);
    segMesh.position.set(0, 0.09, 0);
    segMesh.scale.set(radiusScale, 0.96, radiusScale);
    joint.add(segMesh);

    if (i === segCount - 1) {
      const puff = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.084, 16, 12)), whiteFurMat);
      puff.position.set(0, 0.18, 0);
      puff.scale.set(0.92, 1.15, 0.92);
      joint.add(puff);
    }

    parentTail.add(joint);
    tailJoints.push(joint);
    parentTail = joint;
  }

  // ── Graceful Slender Neck & Iconic Golden Pearl Collar! ──────────────────
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.18, 0.29);
  bodyPivot.add(neckPivot);

  // Slender elegant neck cylinder bridging shoulders to head
  const neckMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.145, 0.175, 0.22, 20)),
    whiteFurMat
  );
  neckMesh.position.set(0, 0.06, 0.03);
  neckPivot.add(neckMesh);

  // SIGNATURE ARISTOCATS GOLDEN COLLAR WITH 12 GLEAMING PEARL STUDS!
  const collarGroup = new THREE.Group();
  collarGroup.position.set(0, 0.065, 0.045);
  collarGroup.rotation.x = 0.22;

  const collarBand = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.165, 0.032, 14, 36)),
    collarGoldMat
  );
  collarBand.rotation.x = Math.PI / 2;
  collarBand.scale.set(1.04, 1.0, 1.25);
  collarGroup.add(collarBand);

  const pearlGeo = trackGeo(new THREE.SphereGeometry(0.022, 12, 10));
  const pearlCount = 12;
  for (let i = 0; i < pearlCount; i++) {
    const a = (i / pearlCount) * Math.PI * 2;
    const pearl = new THREE.Mesh(pearlGeo, collarPearlMat);
    pearl.position.set(Math.cos(a) * 0.194, 0.0, Math.sin(a) * 0.186);
    collarGroup.add(pearl);
  }
  neckPivot.add(collarGroup);

  // ── Head Group ───────────────────────────────────────────────────────────
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.14, 0.07);
  neckPivot.add(headPivot);

  const headMesh = new THREE.Mesh(trackGeo(buildHeadGeometry()), headMat);
  headMesh.position.set(0, 0.23, 0);
  headPivot.add(headMesh);

  // Delicate sleek swept forehead tuft (matches Duchess subtle crown sweep!)
  const crownTuftGeo = trackGeo(new THREE.ConeGeometry(0.062, 0.17, 12));
  const crownTuft1 = new THREE.Mesh(crownTuftGeo, earOuterMat);
  crownTuft1.position.set(-0.02, 0.60, 0.10);
  crownTuft1.rotation.set(0.62, 0, -0.45);
  crownTuft1.scale.set(0.8, 1.0, 0.45);
  headPivot.add(crownTuft1);

  // Iconic SWEEPING outward feathery cheek-tufts (exact silhouette from the reference image!)
  const cheekTuftBig = trackGeo(new THREE.ConeGeometry(0.105, 0.26, 12));
  const cheekTuftSmall = trackGeo(new THREE.ConeGeometry(0.078, 0.19, 10));
  for (const side of [-1, 1] as const) {
    const upperSwept = new THREE.Mesh(cheekTuftBig, whiteFurMat);
    upperSwept.position.set(side * 0.45, 0.21, 0.08);
    upperSwept.rotation.z = side * -1.24; // sweeps outward & slightly upward!
    upperSwept.rotation.y = side * -0.18;
    upperSwept.scale.set(0.9, 1.0, 0.36);
    headPivot.add(upperSwept);

    const midSwept = new THREE.Mesh(cheekTuftSmall, whiteFurMat);
    midSwept.position.set(side * 0.42, 0.12, 0.11);
    midSwept.rotation.z = side * -1.62;
    midSwept.rotation.y = side * -0.22;
    midSwept.scale.set(0.85, 1.0, 0.36);
    headPivot.add(midSwept);
  }

  // ── Wide Graceful Rounded-Triangle Ears (dusty lilac-rose inner cups!) ───
  const buildEar = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.255, 0.495, -0.02);
    pivot.rotation.set(0.10, side * 0.14, side * -0.34);

    const outer = new THREE.Mesh(trackGeo(buildOuterEarGeometry()), earOuterMat);
    pivot.add(outer);

    const inner = new THREE.Mesh(trackGeo(buildInnerEarGeometry()), innerEarMaterial);
    inner.position.set(0, 0.032, 0.068);
    pivot.add(inner);

    const earFluff = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.044, 0.12, 10)), whiteFurMat);
    earFluff.position.set(-side * 0.06, 0.062, 0.095);
    earFluff.rotation.z = side * -0.68;
    earFluff.scale.set(0.85, 1.0, 0.42);
    pivot.add(earFluff);
    return pivot;
  };

  const leftEarPivot = buildEar(1);
  const rightEarPivot = buildEar(-1);
  headPivot.add(leftEarPivot, rightEarPivot);

  // ── Iconic Aristocats Cerulean Almond Eyes + Feathered Winged Eyelashes! ─
  const eyeRadius = 0.128;
  const eyeGeo = trackGeo(buildEyeDomeGeometry(eyeRadius));
  const pupilGeo = trackGeo(new THREE.CircleGeometry(0.042, 24));
  const upperLidGeo = trackGeo(
    new THREE.SphereGeometry(eyeRadius + 0.01, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56)
  );
  const lowerLidGeo = trackGeo(
    new THREE.SphereGeometry(eyeRadius + 0.008, 24, 14, 0, Math.PI * 2, Math.PI * 0.44, Math.PI * 0.56)
  );
  const lashCurveGeo = (side: -1 | 1) =>
    trackGeo(
      new THREE.TubeGeometry(
        new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(side * -0.112, 0.046, 0.088),
          new THREE.Vector3(side * 0.012, 0.128, 0.120),
          new THREE.Vector3(side * 0.132, 0.062, 0.080)
        ),
        18,
        0.0135,
        8,
        false
      )
    );

  const buildEye = (side: -1 | 1): CatEyeRig => {
    const group = new THREE.Group();
    const basePos = new THREE.Vector3(side * 0.155, 0.265, 0.325);
    group.position.copy(basePos);
    group.rotation.y = side * 0.22;
    group.rotation.z = side * 0.06; // graceful slight almond slant!

    const eyeBall = new THREE.Mesh(eyeGeo, irisMaterial);
    eyeBall.scale.set(0.95, 1.05, 0.54);
    group.add(eyeBall);

    const pupil = new THREE.Mesh(pupilGeo, pupilMaterial);
    pupil.scale.set(0.95, 1.06, 1);
    pupil.position.set(0, 0.002, eyeRadius * 0.54 + 0.006);
    group.add(pupil);

    // Classic single clean window highlight dot (refined Duchess sparkle!)
    const catchGroup = new THREE.Group();
    catchGroup.position.set(0, 0, eyeRadius * 0.54 + 0.011);
    const bigCatch = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.019, 14)), catchlightMat);
    bigCatch.position.set(-0.025, 0.032, 0);
    catchGroup.add(bigCatch);
    group.add(catchGroup);

    const uLidMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xf6f2f7),
        normalMap: textures.furNormal,
        normalScale: new THREE.Vector2(0.14, 0.14),
        roughness: 0.80,
        sheen: 0.32,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xffffff),
      })
    );
    upperLidMaterials.push(uLidMat);
    const upperLid = new THREE.Group();
    const uMesh = new THREE.Mesh(upperLidGeo, uLidMat);
    uMesh.scale.set(0.97, 1.08, 0.58);
    upperLid.add(uMesh);
    upperLid.rotation.x = -1.52;
    group.add(upperLid);

    const lLidMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xf8f4f9),
        normalMap: textures.furNormal,
        normalScale: new THREE.Vector2(0.14, 0.14),
        roughness: 0.80,
        sheen: 0.32,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xffffff),
      })
    );
    lowerLidMaterials.push(lLidMat);
    const lowerLid = new THREE.Group();
    const lMesh = new THREE.Mesh(lowerLidGeo, lLidMat);
    lMesh.scale.set(0.97, 1.08, 0.57);
    lowerLid.add(lMesh);
    lowerLid.rotation.x = 1.52;
    group.add(lowerLid);

    const lash = new THREE.Mesh(lashCurveGeo(side), lashMaterial);
    group.add(lash);

    // Classic feathered 3-flick Aristocats winged eyelashes sweeping off the outer eye corner!
    for (const [len, dy, ang] of [
      [0.056, 0.095, 0.38],
      [0.068, 0.070, 0.16],
      [0.048, 0.046, -0.08],
    ]) {
      const wing = new THREE.Mesh(
        trackGeo(
          new THREE.TubeGeometry(
            new THREE.QuadraticBezierCurve3(
              new THREE.Vector3(side * 0.115, dy, 0.084),
              new THREE.Vector3(side * (0.115 + len * 0.55), dy + Math.sin(ang) * len * 0.6, 0.072),
              new THREE.Vector3(side * (0.115 + len), dy + Math.sin(ang) * len, 0.054)
            ),
            8,
            0.0068,
            6,
            false
          )
        ),
        lashMaterial
      );
      group.add(wing);
    }

    headPivot.add(group);
    return { group, irisMesh: eyeBall, pupil, catchGroup, upperLid, lowerLid, lash, basePos, side };
  };

  const leftEye = buildEye(1);
  const rightEye = buildEye(-1);

  // ── Thin, Graceful High-Arched Aristocats Eyebrows! ──────────────────────
  const buildBrow = (side: -1 | 1): THREE.Group => {
    const bp = new THREE.Group();
    bp.position.set(side * 0.16, 0.445, 0.328);
    bp.rotation.y = side * 0.22;
    const mesh = new THREE.Mesh(trackGeo(buildBrowArc(side)), browMaterial);
    bp.add(mesh);
    headPivot.add(bp);
    return bp;
  };
  const leftBrowPivot = buildBrow(1);
  const rightBrowPivot = buildBrow(-1);

  // ── Graceful Sculpted Snout, Burgundy-Rose Nose & Joyful Open Smile! ─────
  const muzzleBridge = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.10, 18, 14)), whiteFurMat);
  muzzleBridge.scale.set(0.86, 0.84, 1.24);
  muzzleBridge.position.set(0, 0.175, 0.382);
  headPivot.add(muzzleBridge);

  const muzzlePadGeo = trackGeo(new THREE.SphereGeometry(0.084, 18, 14));
  for (const side of [-1, 1] as const) {
    const pad = new THREE.Mesh(muzzlePadGeo, whiteFurMat);
    pad.scale.set(1.18, 0.82, 0.9);
    pad.position.set(side * 0.066, 0.125, 0.415);
    headPivot.add(pad);
  }

  const chinPad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.058, 14, 12)), whiteFurMat);
  chinPad.scale.set(1.12, 0.62, 0.78);
  chinPad.position.set(0, 0.068, 0.415);
  headPivot.add(chinPad);

  // Muted burgundy-plum triangular button nose matching Duchess reference!
  const nose = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.044, 16, 12)), noseMaterial);
  nose.scale.set(1.32, 0.84, 0.82);
  nose.position.set(0, 0.176, 0.49);
  headPivot.add(nose);

  const philtrum = new THREE.Mesh(
    trackGeo(
      new THREE.TubeGeometry(
        new THREE.LineCurve3(new THREE.Vector3(0, 0.156, 0.484), new THREE.Vector3(0, 0.122, 0.482)),
        4,
        0.0068,
        6,
        false
      )
    ),
    mouthLineMaterial
  );
  headPivot.add(philtrum);

  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, 0.11, 0.474);
  headPivot.add(mouthGroup);

  const mouthSmile = new THREE.Group();
  mouthSmile.add(new THREE.Mesh(trackGeo(buildSmileArc(-1)), mouthLineMaterial));
  mouthSmile.add(new THREE.Mesh(trackGeo(buildSmileArc(1)), mouthLineMaterial));
  mouthGroup.add(mouthSmile);

  const mouthOpen = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.044, 12, 10)), mouthInnerMaterial);
  mouthOpen.position.set(0, -0.024, -0.008);
  mouthOpen.scale.set(0.001, 0.001, 0.001);
  mouthGroup.add(mouthOpen);

  // 3 ultra-delicate dark curved ink whiskers fanning outward per side
  const buildWhiskerGroup = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    wg.position.set(side * 0.125, 0.128, 0.44);
    wg.rotation.y = side * 0.28;
    wg.add(new THREE.Mesh(trackGeo(buildCurvedWhisker(side, 0.022, 0.28, 0.34)), whiskerMaterial));
    wg.add(new THREE.Mesh(trackGeo(buildCurvedWhisker(side, 0.0, 0.0, 0.37)), whiskerMaterial));
    wg.add(new THREE.Mesh(trackGeo(buildCurvedWhisker(side, -0.024, -0.26, 0.31)), whiskerMaterial));
    return wg;
  };
  const whiskersLeft = buildWhiskerGroup(1);
  const whiskersRight = buildWhiskerGroup(-1);
  headPivot.add(whiskersLeft, whiskersRight);

  return {
    root,
    bodyPivot,
    torsoGroup,
    neckPivot,
    headPivot,
    leftEarPivot,
    rightEarPivot,
    leftEye,
    rightEye,
    leftBrowPivot,
    rightBrowPivot,
    mouthGroup,
    mouthSmile,
    mouthOpen,
    whiskersLeft,
    whiskersRight,
    legs,
    tailJoints,
    shadowMesh,
    materials: {
      furMaterials,
      furUniforms,
      whiteFurMaterials,
      upperLidMaterials,
      lowerLidMaterials,
      lashMaterial,
      browMaterial,
      innerEarMaterial,
      noseMaterial,
      mouthInnerMaterial,
      mouthLineMaterial,
      whiskerMaterial,
      pawPadMaterial,
      shadowMaterial,
      irisMaterial,
    },
    textures,
    dispose() {
      for (const d of disposables) d.dispose();
      textures.dispose();
    },
  };
}
