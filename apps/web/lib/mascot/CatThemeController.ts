import type { CatAppearance } from "./types";

/**
 * Pure read-only observer connected to the website's existing theme state (`html.dark` / `data-theme`).
 * Never modifies theme storage, classes, or website toggle components.
 */
export function readWebsiteAppearance(): CatAppearance {
  if (typeof document === "undefined") return "light";
  const el = document.documentElement;
  if (el.classList.contains("dark")) return "dark";
  if (el.dataset.theme === "dark") return "dark";
  return "light";
}

export class CatThemeController {
  private observer: MutationObserver | null = null;
  private last: CatAppearance;
  private readonly onChange: (mode: CatAppearance) => void;

  constructor(onChange: (mode: CatAppearance) => void) {
    this.onChange = onChange;
    this.last = readWebsiteAppearance();
    this.onChange(this.last);
    this.attach();
  }

  private attach() {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    this.observer = new MutationObserver(() => {
      const next = readWebsiteAppearance();
      if (next !== this.last) {
        this.last = next;
        this.onChange(next);
      }
    });
    this.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
  }

  public getCurrent(): CatAppearance {
    return this.last;
  }

  public dispose() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}
