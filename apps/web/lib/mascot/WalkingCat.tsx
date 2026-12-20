"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CatGuidanceController } from "./CatGuidanceController";
import { CatInteractionController } from "./CatInteractionController";
import { CatLocomotionController } from "./CatLocomotionController";
import { CatMaterialController } from "./CatMaterialController";
import { buildCatRig, createCatLights } from "./CatModel";
import { CatPositionController, getHomePosition } from "./CatPositionController";
import { CatScrollObserver } from "./CatScrollObserver";
import { CatSpeechBubble } from "./CatSpeechBubble";
import { CatThemeController, readWebsiteAppearance } from "./CatThemeController";
import { answerQuestion, getRouteStops, MASCOT_NAME } from "./guide";
import { useMascot } from "./MascotContextProvider";
import type { MascotEventDetail, Point2D, SectionStop } from "./types";
import "./mascot.css";

function CatSvgFallback() {
  return (
    <svg viewBox="0 0 120 120" className="cm-svg-fallback" aria-hidden="true">
      <ellipse cx="60" cy="108" rx="34" ry="7" fill="rgba(0,0,0,0.18)" />
      <path d="M30 44 L24 14 L52 32 Z" className="cm-fb-head" />
      <path d="M90 44 L96 14 L68 32 Z" className="cm-fb-head" />
      <path d="M33 41 L29 20 L48 33 Z" fill="#cab0bc" />
      <path d="M87 41 L91 20 L72 33 Z" fill="#cab0bc" />
      <ellipse cx="60" cy="86" rx="26" ry="22" className="cm-fb-body" />
      <rect x="44" y="68" width="32" height="7" rx="3.5" fill="#d4962c" />
      <circle cx="50" cy="71.5" r="2" fill="#fcf7eb" />
      <circle cx="60" cy="71.5" r="2" fill="#fcf7eb" />
      <circle cx="70" cy="71.5" r="2" fill="#fcf7eb" />
      <circle cx="60" cy="52" r="26" className="cm-fb-head" />
      <ellipse cx="49" cy="52" rx="6.2" ry="6.8" fill="#6fb9d0" />
      <ellipse cx="71" cy="52" rx="6.2" ry="6.8" fill="#6fb9d0" />
      <circle cx="49.5" cy="52.5" r="2.8" fill="#121820" />
      <circle cx="70.5" cy="52.5" r="2.8" fill="#121820" />
      <circle cx="48" cy="50.8" r="1.2" fill="#fff" />
      <circle cx="69" cy="50.8" r="1.2" fill="#fff" />
      <ellipse cx="60" cy="60" rx="3.8" ry="2.4" fill="#84444a" />
      <path d="M53 63 Q60 69 67 63" fill="none" stroke="#281b20" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Autonomous walking 3D quadruped anime kitten companion.
 * Starts seated in the bottom-right corner, wakes up, stretches, stands on all four legs,
 * walks smoothly beside visible sections, sits down, gazes/points at real content, and explains!
 */
export function WalkingCat() {
  const pathname = usePathname() || "/";
  const { snapshot } = useMascot();

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const guidanceRef = useRef<CatGuidanceController | null>(null);
  const posCtrlRef = useRef<CatPositionController | null>(null);
  const locoRef = useRef<CatLocomotionController | null>(null);
  const stopsRef = useRef<SectionStop[]>([]);
  const lastTextRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(false);

  const [catSize, setCatSize] = useState(164);
  const [catPos, setCatPos] = useState<Point2D>({ x: 1100, y: 760 });
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  // Sync latest route stops whenever pathname or snapshot updates
  useEffect(() => {
    stopsRef.current = getRouteStops(pathname, snapshot);
  }, [pathname, snapshot]);

  // Core Three.js WebGL + Quadruped Locomotion + Path + Guidance loop (mounted once, persists across routes!)
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    mountedRef.current = true;

    const vw0 = window.innerWidth;
    const vh0 = window.innerHeight;
    const mob0 = vw0 < 640;
    const home0 = getHomePosition(vw0, vh0, mob0);

    const posCtrl = new CatPositionController(home0);
    posCtrlRef.current = posCtrl;

    const guidance = new CatGuidanceController(posCtrl);
    guidanceRef.current = guidance;

    const loco = new CatLocomotionController();
    locoRef.current = loco;

    setCatPos(home0);
    setCatSize(mob0 ? 124 : 168);

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
    }

    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let envRT: THREE.WebGLRenderTarget | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let rig: ReturnType<typeof buildCatRig> | null = null;
    let matCtrl: CatMaterialController | null = null;
    let themeCtrl: CatThemeController | null = null;
    let canvas: HTMLCanvasElement | null = null;

    if (renderer) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setClearColor(0x000000, 0);

      canvas = renderer.domElement;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.display = "block";
      canvas.setAttribute("aria-hidden", "true");
      host.appendChild(canvas);

      scene = new THREE.Scene();
      pmrem = new THREE.PMREMGenerator(renderer);
      envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture;

      camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
      camera.position.set(0, 0.92, 3.38);
      camera.lookAt(0, 0.48, 0);

      const lights = createCatLights(scene);
      rig = buildCatRig();
      scene.add(rig.root);

      const initTheme = readWebsiteAppearance();
      matCtrl = new CatMaterialController(rig.materials, lights, initTheme);
      themeCtrl = new CatThemeController((mode) => {
        matCtrl?.setTargetAppearance(mode);
        if (scene) scene.environmentIntensity = mode === "dark" ? 0.22 : 0.42;
      });
      scene.environmentIntensity = initTheme === "dark" ? 0.22 : 0.42;

      const sz = mob0 ? 124 : 168;
      renderer.setSize(sz, sz, false);
    }

    const interaction = new CatInteractionController(() => {
      if (loco.getState() === "SLEEPING") {
        loco.setState("IDLE_SITTING");
      }
    });
    interaction.setAnchorElement(host);

    const onResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const mob = vw < 640;
      const sz = mob ? 124 : 168;
      setCatSize(sz);
      renderer?.setSize(sz, sz, false);
    };
    window.addEventListener("resize", onResize, { passive: true });

    let hidden = document.hidden;
    const onVisibility = () => {
      hidden = document.hidden;
    };
    document.addEventListener("visibilitychange", onVisibility);

    let rafId = 0;
    let lastTime = performance.now();
    let lastUiSync = 0;
    let lastBubbleVal: string | null = null;

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (hidden) {
        lastTime = now;
        return;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isMobile = vw < 640;
      const size = isMobile ? 124 : 168;

      // 1) Move cat continuously along safe waypoints
      const step = posCtrl.update(dt, vw, vh, isMobile);

      // 2) Update autonomous story state machine (wake -> stretch -> stand -> walk -> sit -> explain)
      const gSnap = guidance.update(dt, vw, vh, isMobile, step.arrived);

      // Direct gaze toward target element while sitting beside it; otherwise follow user's cursor!
      interaction.setExplicitTargetScreen(
        gSnap.locomotion === "POINTING" || gSnap.locomotion === "LOOKING_AT_TARGET" || gSnap.locomotion === "EXPLAINING"
          ? gSnap.focusPos
          : null
      );

      // Sleep gently after 50s of inactivity when resting idle
      if (gSnap.locomotion === "IDLE_SITTING" && interaction.getIdleSeconds() > 50) {
        loco.setState("SLEEPING");
      } else {
        loco.setState(gSnap.locomotion, gSnap.expression);
      }

      // 3) Advance quadruped 2-bone IK gait & expressions locked to real pixel ground velocity!
      if (rig && matCtrl && renderer && scene && camera) {
        matCtrl.update(dt);
        loco.update(rig, dt, {
          speedPx: step.speedPx,
          maxSpeedPx: posCtrl.getMaxSpeed(),
          headingRadY: step.headingRadY,
          gaze: interaction.getGazeTarget(),
          pointSide: gSnap.pointSide,
        });
        renderer.render(scene, camera);
      }

      // 4) Move the compact cat wrapper directly via GPU transform (zero React re-render overhead!)
      if (stageWrapRef.current) {
        const tx = Math.round(step.pos.x - size * 0.5);
        const ty = Math.round(step.pos.y - size * 0.86);
        stageWrapRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      }

      // Throttle React speech bubble position/text sync (~18fps while walking, instant on text change)
      if (gSnap.bubbleText !== lastBubbleVal || (step.speedPx > 2 && now - lastUiSync > 55)) {
        lastUiSync = now;
        lastBubbleVal = gSnap.bubbleText;
        lastTextRef.current = gSnap.bubbleText ?? lastTextRef.current;
        setCatPos(step.pos);
        setBubbleText(gSnap.bubbleText);
      }
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      mountedRef.current = false;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      interaction.dispose();
      themeCtrl?.dispose();
      rig?.dispose();
      envRT?.dispose();
      pmrem?.dispose();
      renderer?.dispose();
      if (canvas && canvas.parentElement === host) {
        host.removeChild(canvas);
      }
    };
  }, []);

  // Route changes: start fresh from home/current corner and walk to the route's first key section!
  useEffect(() => {
    const quiet = pathname === "/app/private"; // a working screen: the cat stays in its corner and says nothing
    const stops = quiet ? [] : getRouteStops(pathname, snapshot);
    stopsRef.current = stops;
    guidanceRef.current?.clearVisited();
    if (quiet) guidanceRef.current?.commandGoHome(window.innerWidth, window.innerHeight, window.innerWidth < 640);

    let startTimer: number | null = null;
    if (stops.length > 0 && !paused) {
      // Let visitor see Keto sitting calmly in her corner for ~900ms, THEN wake up, stretch & walk over!
      startTimer = window.setTimeout(() => {
        if (!mountedRef.current) return;
        guidanceRef.current?.commandGoToStop(stops[0]);
      }, 900);
    }

    // Observe major sections as visitor scrolls (smooth settle debounce, never frantically chases!)
    const scrollObs = new CatScrollObserver(stops, (stop) => {
      if (paused) return;
      guidanceRef.current?.commandGoToStop(stop);
    });

    return () => {
      if (startTimer) window.clearTimeout(startTimer);
      scrollObs.dispose();
    };
    // Intentionally re-run per route change only (snapshot updates use stopsRef inside callbacks)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, paused]);

  // Listen to real wallet / transaction events and react physically!
  useEffect(() => {
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<MascotEventDetail>).detail;
      if (!detail || !guidanceRef.current) return;
      if (detail.type === "tx_confirmed" || detail.type === "wallet_connected") {
        guidanceRef.current.commandCelebrate(detail.message || "Yay! Confirmed on chain!");
      } else if (detail.type === "tx_error" || detail.type === "wallet_error") {
        guidanceRef.current.commandSpeak(
          detail.message || "Something didn't go through — your balances are safe.",
          "warning"
        );
      } else if (detail.message) {
        guidanceRef.current.commandSpeak(detail.message, "happy");
      }
    };
    window.addEventListener("switch:mascot", onEvt);
    return () => window.removeEventListener("switch:mascot", onEvt);
  }, []);

  const handleContinue = useCallback(() => {
    const stops = stopsRef.current;
    if (!stops.length || !guidanceRef.current) return;
    const currentId = guidanceRef.current.update(0, window.innerWidth, window.innerHeight, window.innerWidth < 640, true).activeStopId;
    const idx = stops.findIndex((s) => s.id === currentId);
    const nextStop = stops[(idx + 1) % stops.length];
    // Smoothly scroll the next section into view so Keto visibly walks right beside it!
    const el = document.querySelector(nextStop.selector) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    window.setTimeout(() => {
      guidanceRef.current?.commandGoToStop(nextStop, true);
    }, 380);
  }, []);

  const handleAsk = useCallback(
    (question: string) => {
      const reply = answerQuestion(question, pathname, snapshot, lastTextRef.current);
      if (reply.startWalkTour) {
        setAskOpen(false);
        setPaused(false);
        guidanceRef.current?.setPaused(false);
        const first = stopsRef.current[0];
        if (first) guidanceRef.current?.commandGoToStop(first, true);
        return;
      }

      if (reply.targetSelector) {
        const el = document.querySelector(reply.targetSelector) as HTMLElement | null;
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
        const customStop: SectionStop = {
          id: `ask-${Date.now()}`,
          selector: reply.targetSelector,
          focusSelector: reply.focusSelector,
          message: reply.text,
          mood: reply.mood,
          pointAt: reply.pointAt,
          preferSide: "right",
        };
        setAskOpen(false);
        setPaused(false);
        guidanceRef.current?.setPaused(false);
        window.setTimeout(() => guidanceRef.current?.commandGoToStop(customStop, true), 300);
        return;
      }

      guidanceRef.current?.commandSpeak(reply.text, reply.mood);
    },
    [pathname, snapshot]
  );

  const handleTogglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      guidanceRef.current?.setPaused(next);
      if (next) {
        guidanceRef.current?.commandGoHome(window.innerWidth, window.innerHeight, window.innerWidth < 640);
      }
      return next;
    });
  }, []);

  // Never sit on a form: when the cat or its bubble would cover an amount box or its "Available" label, it fades away.
  const layerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      const layer = layerRef.current;
      if (!layer) return;
      const mine = [".cm-cat-wrap", ".cm-speech"].map((s) => layer.querySelector(s)?.getBoundingClientRect()).filter((r): r is DOMRect => !!r);
      const quiet = window.location.pathname === "/app/private";
      layer.classList.toggle("cm-quiet", quiet);
      const blockers = ".content .field, .content .chips, .content .seg, .content .btn-accent, .content .card-head" + (quiet ? ", .content .card, .content .btn, .content .gate, .content .cardpill, .content .stats, .content .pills, .content .details, .content .alert, .tabbar" : "");
      const covering = Array.from(document.querySelectorAll(blockers)).some((el) => {
        const f = el.getBoundingClientRect();
        return mine.some((r) => r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top);
      });
      layer.classList.toggle("cm-duck", covering);
    }, 200);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="cm-layer" ref={layerRef} aria-label={`${MASCOT_NAME} walking companion`}>
      <div
        ref={stageWrapRef}
        className="cm-cat-wrap"
        style={{ width: `${catSize}px`, height: `${catSize}px` }}
      >
        <div ref={canvasHostRef} className="cm-canvas-host">
          {webglFailed && <CatSvgFallback />}
        </div>
        <button
          type="button"
          className="cm-hit"
          onClick={() => setAskOpen((v) => !v)}
          onPointerEnter={() => locoRef.current?.setHovered(true)}
          onPointerLeave={() => locoRef.current?.setHovered(false)}
          aria-label={`Talk to ${MASCOT_NAME}`}
          title={`Click to ask ${MASCOT_NAME}`}
        />
      </div>

      <CatSpeechBubble
        catPos={catPos}
        catSize={catSize}
        text={bubbleText}
        askOpen={askOpen}
        paused={paused}
        onDismissText={() => guidanceRef.current?.dismissBubble()}
        onContinue={handleContinue}
        onTogglePause={handleTogglePause}
        onCloseAsk={() => setAskOpen(false)}
        onAsk={handleAsk}
      />
    </div>
  );
}
