"use client";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

const STORAGE_KEY = "switch-theme";

function applyTheme(dark: boolean) {
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.dataset.theme = dark ? "dark" : "light";
  try {
    sessionStorage.setItem(STORAGE_KEY, dark ? "dark" : "light");
  } catch {}
}

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

export function ThemeToggle({ variant = "app" }: { variant?: "app" | "lp" }) {
  const [dark, setDark] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const maskId = useId().replace(/:/g, "");

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggle() {
    const next = !dark;
    const root = document.documentElement;
    const btn = btnRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startVT = (document as Document & { startViewTransition?: (cb: () => void) => ViewTransitionLike }).startViewTransition;

    if (!startVT || reduced || !btn) {
      applyTheme(next);
      setDark(next);
      return;
    }

    const rect = btn.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    root.dataset.themeDir = next ? "to-dark" : "to-light";

    const transition = startVT.call(document, () => {
      flushSync(() => {
        applyTheme(next);
        setDark(next);
      });
    });

    transition.ready
      .then(() => {
        const clipStart = `circle(0px at ${x}px ${y}px)`;
        const clipEnd = `circle(${endRadius}px at ${x}px ${y}px)`;

        document.documentElement.animate(
          { clipPath: next ? [clipStart, clipEnd] : [clipEnd, clipStart] },
          {
            duration: next ? 540 : 500,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            fill: "forwards",
            pseudoElement: next ? "::view-transition-new(root)" : "::view-transition-old(root)",
          }
        );
      })
      .catch(() => {});

    transition.finished
      .finally(() => {
        delete root.dataset.themeDir;
      });
  }

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={toggle}
      className={`theme-btn${variant === "lp" ? " lp-theme" : ""}`}
      data-dark={dark ? "1" : "0"}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      aria-pressed={dark}
      title={dark ? "Light mode" : "Dark mode"}
    >
      <svg className="theme-ico" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="24" height="24" fill="#fff" />
            <circle className="theme-cut" cx="17" cy="7" r="6.2" fill="#000" />
          </mask>
        </defs>
        <circle className="theme-core" cx="12" cy="12" r="5" fill="currentColor" mask={`url(#${maskId})`} />
        <g className="theme-rays" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <line x1="12" y1="2.2" x2="12" y2="4.2" />
          <line x1="12" y1="19.8" x2="12" y2="21.8" />
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
          <line x1="2.2" y1="12" x2="4.2" y2="12" />
          <line x1="19.8" y1="12" x2="21.8" y2="12" />
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
        </g>
        <path
          className="theme-star"
          d="M18.8 3.6 L19.35 5.15 L20.9 5.7 L19.35 6.25 L18.8 7.8 L18.25 6.25 L16.7 5.7 L18.25 5.15 Z"
          fill="currentColor"
        />
      </svg>
    </button>
  );
}
