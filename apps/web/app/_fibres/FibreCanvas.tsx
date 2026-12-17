"use client";

import { useEffect, useRef } from "react";
import {
  BEAD_FRAG,
  BEAD_VERT,
  BLUR_FRAG,
  COMPOSITE_FRAG,
  QUAD_VERT,
  STRAND_FRAG,
  STRAND_VERT,
} from "./shaders";
import { STORY_TRACKS, sToTau } from "./tracks";

interface FibreCanvasProps {
  onFrame: (tau: number, introSec: number, scrollS: number) => void;
  reducedMotion: boolean;
}

function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return [r * r, g * g, b * b];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSeeds(count: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const arr = new Float32Array(count * 8);
  for (let i = 0; i < count * 8; i++) {
    arr[i] = rng();
  }
  return arr;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || "Shader compile error");
  }
  return s;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string) {
  const p = gl.createProgram()!;
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || "Program link error");
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return p;
}

interface FBO {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

function createFbo(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  isFloat: boolean,
): FBO {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (isFloat) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

export function FibreCanvas({ onFrame, reducedMotion }: FibreCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      powerPreference: "high-performance",
    });

    let rafId = 0;
    let sSm = 0;
    const startMs = performance.now();
    let lastMs = startMs;

    if (!gl) {
      const tickFallback = (now: number) => {
        const dt = Math.min((now - lastMs) / 1000, 0.1);
        lastMs = now;
        const K = Math.max(1, 0.22 * window.innerHeight);
        const target = Math.min(18, Math.max(0, window.scrollY / K));
        sSm = reducedMotion ? target : target + (sSm - target) * Math.exp(-dt / 0.15);
        const tau = sToTau(sSm);
        const introSec = reducedMotion ? 10 : (now - startMs) / 1000;
        onFrameRef.current(tau, introSec, sSm);
        rafId = requestAnimationFrame(tickFallback);
      };
      rafId = requestAnimationFrame(tickFallback);
      return () => cancelAnimationFrame(rafId);
    }

    const hasFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
    const strandProg = createProgram(gl, STRAND_VERT, STRAND_FRAG);
    const beadProg = createProgram(gl, BEAD_VERT, BEAD_FRAG);
    const blurProg = createProgram(gl, QUAD_VERT, BLUR_FRAG);
    const compProg = createProgram(gl, QUAD_VERT, COMPOSITE_FRAG);

    const createSeedVao = (count: number, seed: number) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, createSeeds(count, seed), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(1, 1);
      gl.bindVertexArray(null);
      return { vao, buf, count };
    };

    const createPointVao = (count: number, seed: number) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, createSeeds(count, seed), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      gl.bindVertexArray(null);
      return { vao, buf, count };
    };

    const heroVao = createSeedVao(300, 101);
    const brushVao = createSeedVao(460, 202);
    const beamVao = createSeedVao(250, 303);
    const irisVao = createSeedVao(720, 404);
    const lineVao = createSeedVao(3, 505);
    const wallBeadVao = createPointVao(300, 606);
    const w2BeadVao = createPointVao(300, 707);
    const bokehVao = createPointVao(30, 808);
    const quadVao = gl.createVertexArray()!;

    const colBg = hexToLinear("#0e0904");
    const colHigh = hexToLinear("#f7e6c4");
    const colGold = hexToLinear("#e7bd64");
    const colDeep = hexToLinear("#a56e36");

    let fboScene: FBO | null = null;
    let fboQ1: FBO | null = null;
    let fboQ2: FBO | null = null;
    let fboE1: FBO | null = null;
    let fboE2: FBO | null = null;
    let w = 0;
    let h = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.6);
      w = Math.max(1, Math.floor(window.innerWidth * dpr));
      h = Math.max(1, Math.floor(window.innerHeight * dpr));
      canvas.width = w;
      canvas.height = h;
      const qw = Math.max(1, Math.floor(w / 4));
      const qh = Math.max(1, Math.floor(h / 4));
      const ew = Math.max(1, Math.floor(w / 8));
      const eh = Math.max(1, Math.floor(h / 8));
      fboScene = createFbo(gl, w, h, hasFloat);
      fboQ1 = createFbo(gl, qw, qh, hasFloat);
      fboQ2 = createFbo(gl, qw, qh, hasFloat);
      fboE1 = createFbo(gl, ew, eh, hasFloat);
      fboE2 = createFbo(gl, ew, eh, hasFloat);
    };
    resize();
    window.addEventListener("resize", resize);

    const uS = (name: string) => gl.getUniformLocation(strandProg, name);
    const uB = (name: string) => gl.getUniformLocation(beadProg, name);

    const render = (now: number) => {
      const dt = Math.min((now - lastMs) / 1000, 0.1);
      lastMs = now;
      const K = Math.max(1, 0.22 * window.innerHeight);
      const target = Math.min(18, Math.max(0, window.scrollY / K));
      sSm = reducedMotion ? target : target + (sSm - target) * Math.exp(-dt / 0.15);

      const tau = sToTau(sSm);
      const introSec = reducedMotion ? 10 : (now - startMs) / 1000;
      const timeSec = reducedMotion ? 0 : (now - startMs) / 1000;
      onFrameRef.current(tau, introSec, sSm);

      if (!fboScene || !fboQ1 || !fboQ2 || !fboE1 || !fboE2) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const aspect = w / Math.max(h, 1);
      const isNarrow = window.innerWidth <= 820 || aspect < 1.0;
      const halfH = 6.0 * Math.tan((30 * Math.PI) / 360);
      const halfW = halfH * aspect;

      const camDolly = STORY_TRACKS.camDolly.eval(tau);
      const camYaw = STORY_TRACKS.camYaw.eval(tau);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene.fbo);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);

      gl.useProgram(strandProg);
      gl.uniform1f(uS("uTime"), timeSec);
      gl.uniform1f(uS("uAspect"), aspect);
      gl.uniform1f(uS("uDpr"), dpr);
      gl.uniform2f(uS("uRes"), w, h);
      gl.uniform1f(uS("uHalfW"), halfW);
      gl.uniform1f(uS("uHalfH"), halfH);
      gl.uniform1f(uS("uCamDolly"), camDolly);
      gl.uniform1f(uS("uCamYaw"), camYaw);
      gl.uniform3fv(uS("uColHighlight"), colHigh);
      gl.uniform3fv(uS("uColGold"), colGold);
      gl.uniform3fv(uS("uColDeep"), colDeep);

      // 1. Hero Fan
      const heroAlpha = STORY_TRACKS.heroAlpha.eval(tau);
      const heroReveal = STORY_TRACKS.introLength.eval(introSec);
      const heroCount =
        STORY_TRACKS.introStrands.eval(introSec) * STORY_TRACKS.heroThinOut.eval(tau);
      const heroDrop = STORY_TRACKS.heroOriginDrop.eval(tau);
      const heroOriginY = (isNarrow ? 0.36 : 0.55) + heroDrop;
      const heroOriginX = 1.0 + STORY_TRACKS.heroShiftRight.eval(tau);
      const heroWaveAmp = STORY_TRACKS.heroWaveAmp.eval(tau);
      const heroCurl = STORY_TRACKS.heroCurl.eval(tau);
      const heroWallX = STORY_TRACKS.wallX.eval(tau);
      const heroWallDim = STORY_TRACKS.introSettle.eval(introSec);
      const heroSpread = 2.05 * (isNarrow ? 0.85 : 1.0) * (0.4 + 0.6 * STORY_TRACKS.heroThinOut.eval(tau));
      const heroLength = halfW * 2.1 * (isNarrow ? 1.5 : 1.0);

      if (heroAlpha > 0.005 && heroReveal > 0.005) {
        gl.bindVertexArray(heroVao.vao);
        gl.uniform1i(uS("uMode"), 0);
        gl.uniform1f(uS("uFocus"), 6.0 - camDolly * 0.9);
        gl.uniform1f(uS("uDof"), 0.04);
        gl.uniform1f(uS("uWidth"), 1.85);
        gl.uniform1f(uS("uAlpha"), heroAlpha * 0.48);
        gl.uniform1f(uS("uCountFrac"), heroCount * 0.3);
        gl.uniform2f(uS("uOrigin"), heroOriginX, heroOriginY);
        gl.uniform1f(uS("uLength"), heroLength);
        gl.uniform1f(uS("uSpread"), heroSpread);
        gl.uniform1f(uS("uReveal"), heroReveal);
        gl.uniform1f(uS("uWaveAmp"), heroWaveAmp);
        gl.uniform1f(uS("uDroop"), 0.15);
        gl.uniform1f(uS("uCurl"), heroCurl);
        gl.uniform1f(uS("uWallX"), heroWallX);
        gl.uniform1f(uS("uWallDim"), heroWallDim);
        gl.uniform1f(uS("uWallSharp"), 1.0);
        gl.uniform1f(uS("uBendType"), 0.0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 194, heroVao.count);
      }

      // 2. Connecting line
      const lineRev = STORY_TRACKS.lineReveal.eval(tau);
      if (lineRev > 0.005) {
        gl.bindVertexArray(lineVao.vao);
        gl.uniform1i(uS("uMode"), 3);
        gl.uniform1f(uS("uFocus"), 6.0 - camDolly * 0.9);
        gl.uniform1f(uS("uDof"), 0.01);
        gl.uniform1f(uS("uWidth"), 2.4);
        gl.uniform1f(uS("uAlpha"), lineRev * 0.9);
        gl.uniform1f(uS("uCountFrac"), 1.0);
        gl.uniform2f(uS("uOrigin"), 1.0, STORY_TRACKS.brushNodeY.eval(tau));
        gl.uniform1f(uS("uBeamX"), STORY_TRACKS.brushNodeX.eval(tau));
        gl.uniform1f(uS("uReveal"), lineRev);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 194, lineVao.count);
      }

      // 3. Brush
      const brushRev = STORY_TRACKS.brushReveal.eval(tau);
      const brushWidth = STORY_TRACKS.brushWidth.eval(tau);
      const brushNodeX = STORY_TRACKS.brushNodeX.eval(tau);
      const brushNodeY = STORY_TRACKS.brushNodeY.eval(tau);
      const brushDroop = STORY_TRACKS.brushDroop.eval(tau);
      const brushSpread = STORY_TRACKS.brushSpread.eval(tau) * (isNarrow ? 0.85 : 1.0);
      const w2Str = STORY_TRACKS.w2Strength.eval(tau);
      const w2X = STORY_TRACKS.w2WallX.eval(tau);

      if (brushRev > 0.005 && brushWidth > 0.01) {
        gl.bindVertexArray(brushVao.vao);
        gl.uniform1i(uS("uMode"), 0);
        const brushFocus = 6.0 + Math.max(0, (8.0 - tau) * 2.8);
        gl.uniform1f(uS("uFocus"), brushFocus);
        gl.uniform1f(uS("uDof"), 0.045);
        gl.uniform1f(uS("uWidth"), brushWidth);
        gl.uniform1f(uS("uAlpha"), Math.min(1.0, brushWidth / 1.9) * 0.42);
        gl.uniform1f(uS("uCountFrac"), 0.46);
        gl.uniform2f(uS("uOrigin"), brushNodeX, brushNodeY);
        gl.uniform1f(uS("uLength"), halfW * 1.3 * (isNarrow ? 1.4 : 1.0));
        gl.uniform1f(uS("uSpread"), brushSpread);
        gl.uniform1f(uS("uReveal"), brushRev);
        gl.uniform1f(uS("uWaveAmp"), 0.14);
        gl.uniform1f(uS("uDroop"), brushDroop);
        gl.uniform1f(uS("uCurl"), 0.2);
        gl.uniform1f(uS("uWallX"), w2X);
        gl.uniform1f(uS("uWallDim"), w2Str);
        gl.uniform1f(uS("uWallSharp"), w2Str);
        gl.uniform1f(uS("uBendType"), 0.55);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 194, brushVao.count);
      }

      // 4. Beam -> Hourglass -> Tube
      const tubeAlpha = STORY_TRACKS.tubeAlpha.eval(tau);
      const beamRev = STORY_TRACKS.beamReveal.eval(tau);
      if (tubeAlpha > 0.005 && beamRev > 0.005) {
        gl.bindVertexArray(beamVao.vao);
        gl.uniform1i(uS("uMode"), 1);
        const hgDof = STORY_TRACKS.hgDof.eval(tau);
        const isTwistSoft = tau > 12.8 && tau < 14.0;
        gl.uniform1f(uS("uFocus"), isTwistSoft ? 15.0 : 6.0 - camDolly * 0.5);
        gl.uniform1f(uS("uDof"), hgDof);
        gl.uniform1f(uS("uWidth"), STORY_TRACKS.hgWidth.eval(tau));
        gl.uniform1f(uS("uAlpha"), tubeAlpha * 0.52);
        gl.uniform1f(uS("uCountFrac"), 0.25);
        gl.uniform1f(uS("uReveal"), beamRev);
        gl.uniform1f(uS("uBeamX"), STORY_TRACKS.beamX.eval(tau));
        gl.uniform1f(uS("uBeamRadius"), STORY_TRACKS.beamRadius.eval(tau) * (isNarrow ? 0.7 : 1.0));
        gl.uniform1f(uS("uBeamRoll"), STORY_TRACKS.beamRoll.eval(tau));
        gl.uniform1f(uS("uHgMix"), STORY_TRACKS.hgMix.eval(tau));
        gl.uniform1f(uS("uHgTwist"), STORY_TRACKS.hgTwist.eval(tau));
        gl.uniform1f(uS("uSnap"), STORY_TRACKS.hgMix.eval(tau));
        gl.uniform1f(uS("uTubeMix"), STORY_TRACKS.tubeMix.eval(tau));
        gl.uniform1f(uS("uTubeScale"), STORY_TRACKS.tubeScale.eval(tau) * (isNarrow ? 0.72 : 1.0));
        gl.uniform1f(uS("uTubeX"), STORY_TRACKS.tubeX.eval(tau));
        gl.uniform1f(uS("uTubeTiltX"), STORY_TRACKS.tubeTiltX.eval(tau));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 194, beamVao.count);
      }

      // 5. Radial Iris
      const irisAlpha = STORY_TRACKS.irisAlpha.eval(tau);
      if (irisAlpha > 0.005) {
        gl.bindVertexArray(irisVao.vao);
        gl.uniform1i(uS("uMode"), 2);
        gl.uniform1f(uS("uFocus"), 6.0);
        gl.uniform1f(uS("uDof"), 0.02);
        gl.uniform1f(uS("uWidth"), 1.65);
        gl.uniform1f(uS("uAlpha"), irisAlpha * 0.44);
        gl.uniform1f(uS("uCountFrac"), 0.72);
        const irisScale = isNarrow ? 0.65 : 1.0;
        gl.uniform1f(uS("uIrisInnerR"), STORY_TRACKS.irisInnerR.eval(tau) * irisScale);
        gl.uniform1f(uS("uIrisOuterR"), STORY_TRACKS.irisOuterR.eval(tau) * irisScale);
        gl.uniform1f(uS("uIrisTilt"), STORY_TRACKS.irisTilt.eval(tau));
        gl.uniform1f(uS("uIrisY"), isNarrow ? 0.32 : STORY_TRACKS.irisY.eval(tau));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 194, irisVao.count);
      }

      // 6. Beads
      gl.useProgram(beadProg);
      gl.uniform1f(uB("uTime"), timeSec);
      gl.uniform1f(uB("uAspect"), aspect);
      gl.uniform1f(uB("uDpr"), dpr);
      gl.uniform1f(uB("uHalfW"), halfW);
      gl.uniform1f(uB("uHalfH"), halfH);
      gl.uniform1f(uB("uCamDolly"), camDolly);
      gl.uniform1f(uB("uCamYaw"), camYaw);
      gl.uniform3fv(uB("uColHighlight"), colHigh);
      gl.uniform3fv(uB("uColGold"), colGold);

      const wallBeadAlpha = STORY_TRACKS.wallBeadAlpha.eval(tau) * heroWallDim;
      if (wallBeadAlpha > 0.005) {
        gl.bindVertexArray(wallBeadVao.vao);
        gl.uniform1i(uB("uIsBokeh"), 0);
        gl.uniform1f(uB("uAlpha"), wallBeadAlpha * 0.85);
        gl.uniform2f(uB("uOrigin"), heroOriginX, heroOriginY);
        gl.uniform1f(uB("uLength"), heroLength);
        gl.uniform1f(uB("uSpread"), heroSpread);
        gl.uniform1f(uB("uWaveAmp"), heroWaveAmp);
        gl.uniform1f(uB("uDroop"), 0.15);
        gl.uniform1f(uB("uCurl"), heroCurl);
        gl.uniform1f(uB("uWallX"), heroWallX);
        gl.uniform1f(uB("uBendType"), 0.0);
        gl.drawArrays(gl.POINTS, 0, wallBeadVao.count);
      }

      const w2BeadAlpha = STORY_TRACKS.w2BeadAlpha.eval(tau);
      if (w2BeadAlpha > 0.005) {
        gl.bindVertexArray(w2BeadVao.vao);
        gl.uniform1i(uB("uIsBokeh"), 0);
        gl.uniform1f(uB("uAlpha"), w2BeadAlpha * 0.85);
        gl.uniform2f(uB("uOrigin"), brushNodeX, brushNodeY);
        gl.uniform1f(uB("uLength"), halfW * 1.3 * (isNarrow ? 1.4 : 1.0));
        gl.uniform1f(uB("uSpread"), brushSpread);
        gl.uniform1f(uB("uWaveAmp"), 0.14);
        gl.uniform1f(uB("uDroop"), brushDroop);
        gl.uniform1f(uB("uCurl"), 0.2);
        gl.uniform1f(uB("uWallX"), w2X);
        gl.uniform1f(uB("uBendType"), 0.55);
        gl.drawArrays(gl.POINTS, 0, w2BeadVao.count);
      }

      const bokehIntro = Math.min(1, Math.max(0, (introSec - 0.9) / 0.9));
      const bokehAlpha = bokehIntro * STORY_TRACKS.bokehScrollFade.eval(tau);
      if (bokehAlpha > 0.005) {
        gl.bindVertexArray(bokehVao.vao);
        gl.uniform1i(uB("uIsBokeh"), 1);
        gl.uniform1f(uB("uAlpha"), bokehAlpha);
        gl.uniform1f(uB("uScrollParallax"), sSm * 0.08);
        gl.drawArrays(gl.POINTS, 0, bokehVao.count);
      }

      // Bloom passes
      gl.disable(gl.BLEND);
      gl.bindVertexArray(quadVao);
      gl.useProgram(blurProg);
      const uTex = gl.getUniformLocation(blurProg, "uTex");
      const uDir = gl.getUniformLocation(blurProg, "uDir");
      const uTexel = gl.getUniformLocation(blurProg, "uTexel");
      gl.uniform1i(uTex, 0);

      const runBlurPass = (srcTex: WebGLTexture, dst: FBO, dx: number, dy: number) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform2f(uDir, dx, dy);
        gl.uniform2f(uTexel, 1 / dst.w, 1 / dst.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };

      runBlurPass(fboScene.tex, fboQ1, 1, 0);
      runBlurPass(fboQ1.tex, fboQ2, 0, 1);
      runBlurPass(fboQ2.tex, fboE1, 1, 0);
      runBlurPass(fboE1.tex, fboE2, 0, 1);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboScene.tex);
      gl.uniform1i(gl.getUniformLocation(compProg, "uSharp"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fboQ2.tex);
      gl.uniform1i(gl.getUniformLocation(compProg, "uBlurQ"), 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, fboE2.tex);
      gl.uniform1i(gl.getUniformLocation(compProg, "uBlurE"), 2);
      gl.uniform3fv(gl.getUniformLocation(compProg, "uBgLinear"), colBg);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "none",
      }}
    />
  );
}
