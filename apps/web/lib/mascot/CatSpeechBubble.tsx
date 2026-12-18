"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MASCOT_NAME } from "./guide";
import type { Point2D } from "./types";

interface CatSpeechBubbleProps {
  catPos: Point2D;
  catSize: number;
  text: string | null;
  askOpen: boolean;
  paused: boolean;
  onDismissText: () => void;
  onContinue: () => void;
  onTogglePause: () => void;
  onCloseAsk: () => void;
  onAsk: (question: string) => void;
}

const QUICK_PROMPTS = [
  "What should I do next?",
  "Show me around",
  "How does switching work?",
  "Explain this section",
];

/**
 * Compact attached speech bubble + optional on-demand question popover.
 * Tracks Mochi's live screen coordinates and auto-flips left/right/above to prevent clipping.
 */
export function CatSpeechBubble({
  catPos,
  catSize,
  text,
  askOpen,
  paused,
  onDismissText,
  onContinue,
  onTogglePause,
  onCloseAsk,
  onAsk,
}: CatSpeechBubbleProps) {
  const [typed, setTyped] = useState("");
  const [draft, setDraft] = useState("");

  // Subtle natural typing reveal whenever a new message arrives
  useEffect(() => {
    if (!text) {
      setTyped("");
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setTyped(text);
      return;
    }
    setTyped("");
    let i = 0;
    const id = window.setInterval(() => {
      i += 2;
      if (i >= text.length) {
        setTyped(text);
        window.clearInterval(id);
      } else {
        setTyped(text.slice(0, i));
      }
    }, 18);
    return () => window.clearInterval(id);
  }, [text]);

  if (!text && !askOpen) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const isMobile = vw < 640;
  const bubbleW = isMobile ? Math.min(244, vw - 32) : 264;

  // Place bubble cleanly on the side with more space relative to Mochi
  const placeLeft = catPos.x > vw * 0.56 || catPos.x + catSize * 0.5 + bubbleW + 18 > vw;
  let left = placeLeft ? catPos.x - bubbleW - catSize * 0.36 : catPos.x + catSize * 0.36;
  left = Math.max(12, Math.min(vw - bubbleW - 12, left));

  const placeAbove = catPos.y > vh * 0.32;
  const estHeight = askOpen ? 236 : 112;
  let top = placeAbove ? catPos.y - catSize * 0.68 - estHeight : catPos.y - catSize * 0.12;
  top = Math.max(14, Math.min(vh - estHeight - 14, top));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = draft.trim();
    if (!q) return;
    setDraft("");
    onAsk(q);
  };

  return (
    <div
      className={`cm-bubble-wrap ${placeLeft ? "is-left" : "is-right"}`}
      style={{
        width: `${bubbleW}px`,
        transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
      }}
      role="status"
      aria-live="polite"
    >
      {text && (
        <div className="cm-speech">
          <p className="cm-speech-text">{typed || text}</p>
          <div className="cm-speech-actions">
            <button type="button" className="cm-mini-btn" onClick={onTogglePause}>
              {paused ? "Resume" : "Pause"}
            </button>
            <button type="button" className="cm-mini-btn" onClick={onContinue}>
              Next
            </button>
            <button
              type="button"
              className="cm-mini-btn cm-mini-muted"
              onClick={onDismissText}
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {askOpen && (
        <div className="cm-ask-box" role="dialog" aria-label={`Ask ${MASCOT_NAME}`}>
          <div className="cm-ask-head">
            <span>Ask {MASCOT_NAME}</span>
            <button type="button" className="cm-mini-btn cm-mini-muted" onClick={onCloseAsk} aria-label="Close">
              ×
            </button>
          </div>
          <div className="cm-ask-chips">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="cm-chip"
                onClick={() => onAsk(q)}
              >
                {q}
              </button>
            ))}
          </div>
          <form className="cm-ask-form" onSubmit={handleSubmit}>
            <input
              type="text"
              className="cm-ask-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Ask ${MASCOT_NAME}…`}
              aria-label={`Ask ${MASCOT_NAME}`}
            />
            <button type="submit" className="cm-ask-send" aria-label="Send">
              ↑
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
