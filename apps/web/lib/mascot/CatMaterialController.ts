import * as THREE from "three";
import type { CatAppearance } from "./types";

export interface FurUniformHandle {
  uTuxedoMix: { value: number };
  uDarkFur: { value: THREE.Color };
}

/**
 * Patches a MeshPhysicalMaterial so `map` (the Light Mode tuxedo albedo) smoothly blends
 * pixel-for-pixel into genuine deep black fur (`uDarkFur`) in Dark Mode with zero reloads or flicker.
 */
export function attachDualCoatShader(
  material: THREE.MeshPhysicalMaterial,
  cacheKey: string,
  darkHex = 0x0c0d12
): FurUniformHandle {
  const handle: FurUniformHandle = {
    uTuxedoMix: { value: 1.0 },
    uDarkFur: { value: new THREE.Color(darkHex) },
  };
  material.customProgramCacheKey = () => `mochi-coat-${cacheKey}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTuxedoMix = handle.uTuxedoMix;
    shader.uniforms.uDarkFur = handle.uDarkFur;
    shader.fragmentShader =
      `uniform float uTuxedoMix;\nuniform vec3 uDarkFur;\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
      diffuseColor.rgb = mix(uDarkFur, diffuseColor.rgb, uTuxedoMix);`
    );
  };
  return handle;
}

export interface CatMaterialRegistry {
  furMaterials: THREE.MeshPhysicalMaterial[];
  furUniforms: FurUniformHandle[];
  whiteFurMaterials: THREE.MeshPhysicalMaterial[];
  upperLidMaterials: THREE.MeshPhysicalMaterial[];
  lowerLidMaterials: THREE.MeshPhysicalMaterial[];
  lashMaterial: THREE.MeshStandardMaterial;
  browMaterial: THREE.MeshPhysicalMaterial;
  innerEarMaterial: THREE.MeshPhysicalMaterial;
  noseMaterial: THREE.MeshPhysicalMaterial;
  mouthInnerMaterial: THREE.MeshStandardMaterial;
  mouthLineMaterial: THREE.MeshStandardMaterial;
  whiskerMaterial: THREE.MeshStandardMaterial;
  pawPadMaterial: THREE.MeshStandardMaterial;
  shadowMaterial: THREE.MeshBasicMaterial;
  irisMaterial: THREE.MeshPhysicalMaterial;
}

export interface CatLightRig {
  ambient: THREE.AmbientLight;
  hemi: THREE.HemisphereLight;
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rimLeft: THREE.DirectionalLight;
  rimRight: THREE.DirectionalLight;
  faceCatch: THREE.PointLight;
}

/**
 * Smoothly transitions all fur coats, facial tone accents, and local 3D lighting
 * between Light Mode (black-and-white tuxedo kitten) and Dark Mode (completely black kitten
 * with subtle charcoal fur sheen + soft lavender/purple rim lighting ONLY as a lighting effect).
 */
export class CatMaterialController {
  private currentMix = 1.0; // 1 = light tuxedo, 0 = dark pure black
  private targetMix = 1.0;
  private readonly reg: CatMaterialRegistry;
  private readonly lights: CatLightRig;

  // Color anchors
  private readonly whiteLight = new THREE.Color(0xfaf6fb);
  private readonly pureBlack = new THREE.Color(0x0b0c11);
  private readonly darkLidBlack = new THREE.Color(0x0d0e14);
  private readonly lightUpperLid = new THREE.Color(0xf5f0f7);
  private readonly lightLowerLid = new THREE.Color(0xf8f4f9);

  private readonly innerEarLight = new THREE.Color(0xcab0bc);
  private readonly innerEarDark = new THREE.Color(0x3a2a3f);

  private readonly noseLight = new THREE.Color(0x84444a);
  private readonly noseDark = new THREE.Color(0xa66470);

  private readonly browLight = new THREE.Color(0x1b1922);
  private readonly browDark = new THREE.Color(0x7a7094);

  private readonly mouthLineLight = new THREE.Color(0x281b20);
  private readonly mouthLineDark = new THREE.Color(0x6e627a);

  private readonly whiskerLight = new THREE.Color(0x3a323c);
  private readonly whiskerDark = new THREE.Color(0x9a94b0);

  private readonly padLight = new THREE.Color(0xdca0ae);
  private readonly padDark = new THREE.Color(0x4a3447);

  private readonly sheenLight = new THREE.Color(0xf6eff9);
  private readonly sheenDark = new THREE.Color(0x6f6090);

  private readonly hemiSkyLight = new THREE.Color(0xffffff);
  private readonly hemiGroundLight = new THREE.Color(0xdcd8f0);
  private readonly hemiSkyDark = new THREE.Color(0x302b46);
  private readonly hemiGroundDark = new THREE.Color(0x101018);

  private readonly keyLightCol = new THREE.Color(0xfffcf5);
  private readonly keyDarkCol = new THREE.Color(0xe3ddff);

  private readonly fillLightCol = new THREE.Color(0xe2e4ff);
  private readonly fillDarkCol = new THREE.Color(0x6b67a0);

  private readonly rimLightCol = new THREE.Color(0xffffff);
  private readonly rimLavender = new THREE.Color(0xb89cff); // soft lavender rim light
  private readonly rimPeriwinkle = new THREE.Color(0x90a8ff); // cool secondary rim

  constructor(reg: CatMaterialRegistry, lights: CatLightRig, initial: CatAppearance) {
    this.reg = reg;
    this.lights = lights;
    this.currentMix = initial === "light" ? 1 : 0;
    this.targetMix = this.currentMix;
    this.apply(this.currentMix);
  }

  public setTargetAppearance(mode: CatAppearance) {
    this.targetMix = mode === "light" ? 1.0 : 0.0;
  }

  public getMix(): number {
    return this.currentMix;
  }

  public update(dt: number) {
    const diff = this.targetMix - this.currentMix;
    if (Math.abs(diff) < 0.001) {
      if (this.currentMix !== this.targetMix) {
        this.currentMix = this.targetMix;
        this.apply(this.currentMix);
      }
      return;
    }
    // Exponential glide (~380ms visual settle)
    const speed = 1 - Math.exp(-dt * 8.5);
    this.currentMix += diff * speed;
    this.apply(this.currentMix);
  }

  private apply(t: number) {
    const inv = 1 - t; // 0 in light mode, 1 in dark mode

    // Textured tuxedo coats blend smoothly to pure deep black via shader uniform
    for (const h of this.reg.furUniforms) {
      h.uTuxedoMix.value = t;
    }
    for (const m of this.reg.furMaterials) {
      m.sheenColor.lerpColors(this.sheenDark, this.sheenLight, t);
      m.sheen = 0.24 + inv * 0.42; // crisp rich tuxedo black in light; soft velvet sheen in dark
      m.roughness = 0.88 - inv * 0.08;
    }

    // Solid white fur pieces (chest fluff, cheek tufts, muzzle puffs, tucked paws) turn 100% pure black in Dark Mode
    for (const m of this.reg.whiteFurMaterials) {
      m.color.lerpColors(this.pureBlack, this.whiteLight, t);
      m.sheenColor.lerpColors(this.sheenDark, this.sheenLight, t);
      m.sheen = 0.45 + inv * 0.26;
      m.roughness = 0.88 - inv * 0.08;
    }

    // Seamless eyelids match the surrounding face fur in both modes
    for (const m of this.reg.upperLidMaterials) {
      m.color.lerpColors(this.darkLidBlack, this.lightUpperLid, t);
      m.sheenColor.lerpColors(this.sheenDark, this.sheenLight, t);
    }
    for (const m of this.reg.lowerLidMaterials) {
      m.color.lerpColors(this.darkLidBlack, this.lightLowerLid, t);
      m.sheenColor.lerpColors(this.sheenDark, this.sheenLight, t);
    }

    this.reg.innerEarMaterial.color.lerpColors(this.innerEarDark, this.innerEarLight, t);
    this.reg.noseMaterial.color.lerpColors(this.noseDark, this.noseLight, t);
    this.reg.browMaterial.color.lerpColors(this.browDark, this.browLight, t);
    this.reg.mouthLineMaterial.color.lerpColors(this.mouthLineDark, this.mouthLineLight, t);
    this.reg.whiskerMaterial.color.lerpColors(this.whiskerDark, this.whiskerLight, t);
    this.reg.pawPadMaterial.color.lerpColors(this.padDark, this.padLight, t);

    // Soft sky-cerulean blue Aristocats iris glow (graceful in both light porcelain & midnight-black modes)
    this.reg.irisMaterial.emissiveIntensity = 0.08 + inv * 0.16;

    // Ground contact shadow opacity
    this.reg.shadowMaterial.opacity = 0.36 + inv * 0.22;

    // Studio lighting: crisp daylight in Light Mode -> soft key + lavender/periwinkle rim lighting in Dark Mode
    this.lights.ambient.intensity = 0.55 - inv * 0.25;
    this.lights.hemi.color.lerpColors(this.hemiSkyDark, this.hemiSkyLight, t);
    this.lights.hemi.groundColor.lerpColors(this.hemiGroundDark, this.hemiGroundLight, t);
    this.lights.hemi.intensity = 1.05 - inv * 0.32;

    this.lights.key.color.lerpColors(this.keyDarkCol, this.keyLightCol, t);
    this.lights.key.intensity = 1.75 - inv * 0.45;

    this.lights.fill.color.lerpColors(this.fillDarkCol, this.fillLightCol, t);
    this.lights.fill.intensity = 0.72 - inv * 0.16;

    // Lavender/purple rim lighting traces the jet-black kitten silhouette in Dark Mode (lighting ONLY, fur stays black)
    this.lights.rimLeft.color.lerpColors(this.rimLavender, this.rimLightCol, t);
    this.lights.rimLeft.intensity = 0.75 + inv * 2.95;

    this.lights.rimRight.color.lerpColors(this.rimPeriwinkle, this.rimLightCol, t);
    this.lights.rimRight.intensity = 0.45 + inv * 1.85;

    // Gentle face catchlight keeps eyes, pink nose, and muzzle readable without washing out black fur
    this.lights.faceCatch.intensity = 0.32 + inv * 0.52;
  }
}
