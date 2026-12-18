import type { SectionStop } from "./types";

/**
 * Observes real major page sections with IntersectionObserver + scroll-settle debounce.
 * Ignores tiny pixel nudges and avoids making Mochi frantically chase fast scrolling.
 */
export class CatScrollObserver {
  private io: IntersectionObserver | null = null;
  private ratios = new Map<string, number>();
  private settleTimer: number | null = null;
  private lastEmitId: string | null = null;
  private lastScrollY = 0;
  private lastScrollAt = 0;
  private readonly stops: SectionStop[];
  private readonly onSectionSettled: (stop: SectionStop) => void;

  private readonly handleScroll = () => {
    const now = performance.now();
    const dy = Math.abs(window.scrollY - this.lastScrollY);
    this.lastScrollY = window.scrollY;
    this.lastScrollAt = now;
    if (dy < 6) return;

    if (this.settleTimer) window.clearTimeout(this.settleTimer);
    // Wait until scrolling calmly settles before instructing Mochi to walk!
    this.settleTimer = window.setTimeout(() => {
      if (performance.now() - this.lastScrollAt < 260) return;
      this.pickBestSection();
    }, 340);
  };

  constructor(stops: SectionStop[], onSectionSettled: (stop: SectionStop) => void) {
    this.stops = stops;
    this.onSectionSettled = onSectionSettled;
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    this.lastScrollY = window.scrollY;
    this.attach();
  }

  private attach() {
    this.io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.mochiStopId;
          if (!id) continue;
          this.ratios.set(id, e.isIntersecting ? e.intersectionRatio : 0);
        }
        if (this.settleTimer) window.clearTimeout(this.settleTimer);
        this.settleTimer = window.setTimeout(() => this.pickBestSection(), 320);
      },
      {
        threshold: [0, 0.18, 0.35, 0.55, 0.75],
        rootMargin: "-10% 0px -10% 0px",
      }
    );

    for (const stop of this.stops) {
      const el = document.querySelector(stop.selector) as HTMLElement | null;
      if (!el) continue;
      el.dataset.mochiStopId = stop.id;
      this.io.observe(el);
    }
    window.addEventListener("scroll", this.handleScroll, { passive: true });
  }

  private pickBestSection() {
    let bestStop: SectionStop | null = null;
    let bestScore = 0.22;

    const vh = window.innerHeight || 800;
    for (const stop of this.stops) {
      const el = document.querySelector(stop.selector) as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const visTop = Math.max(0, r.top);
      const visBot = Math.min(vh, r.bottom);
      const visH = Math.max(0, visBot - visTop);
      const coverage = visH / Math.max(Math.min(r.height, vh), 1);
      const ratio = Math.max(this.ratios.get(stop.id) ?? 0, coverage);
      if (ratio > bestScore) {
        bestScore = ratio;
        bestStop = stop;
      }
    }

    if (bestStop && bestStop.id !== this.lastEmitId) {
      this.lastEmitId = bestStop.id;
      this.onSectionSettled(bestStop);
    }
  }

  public resetLastEmit() {
    this.lastEmitId = null;
  }

  public dispose() {
    if (this.settleTimer) window.clearTimeout(this.settleTimer);
    if (this.io) {
      this.io.disconnect();
      this.io = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("scroll", this.handleScroll);
    }
  }
}
