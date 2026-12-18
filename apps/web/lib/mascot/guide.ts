import type { MascotAppSnapshot, MascotMood, SectionStop } from "./types";

export const MASCOT_NAME = "Mochi";

export interface GuideReply {
  text: string;
  mood: MascotMood;
  targetSelector?: string;
  focusSelector?: string;
  pointAt?: boolean;
  startWalkTour?: boolean;
}

export function routeLabel(path: string): string {
  if (path === "/") return "Landing page";
  if (path.startsWith("/login")) return "Wallet connect";
  if (path === "/proof" || path.startsWith("/app/proof")) return "On-chain proof";
  if (path === "/app") return "Dashboard";
  if (path.startsWith("/app/borrow")) return "Borrow";
  if (path.startsWith("/app/repay")) return "Repay";
  if (path.startsWith("/app/pay")) return "Pay";
  if (path.startsWith("/app/switch")) return "Switch pool";
  if (path.startsWith("/app/cards")) return "Credit lines";
  if (path.startsWith("/app/activity")) return "Activity";
  return "SWITCH";
}

/** Real section stops Mochi walks beside as visitors enter or scroll each route. */
export function getRouteStops(path: string, snap: MascotAppSnapshot): SectionStop[] {
  if (path === "/") {
    return [
      {
        id: "hero",
        selector: "#l-hero",
        focusSelector: ".l-hero-copy .l-btn.l-dark",
        message: "Meow! Welcome to SWITCH! I'm Mochi — I'll walk around and show you how pool switching works in one transaction.",
        mood: "happy",
        preferSide: "right",
        pointAt: true,
      },
      {
        id: "engrave",
        selector: "#l-engrave",
        message: "Here's the brief in plain English: repay nothing upfront, move debt & collateral together, and revert if any check fails.",
        mood: "curious",
        preferSide: "left",
      },
      {
        id: "shared",
        selector: "#l-shared",
        message: "This is the shared credit card feature — delegate a capped, revocable USDC line straight from your vault.",
        mood: "happy",
        preferSide: "right",
      },
      {
        id: "migrate",
        selector: "#l-mig",
        message: "Watch Pool A move through the Router into Pool B atomically. Every check passes, or the whole transaction reverts cleanly.",
        mood: "proud",
        preferSide: "left",
      },
      {
        id: "savings",
        selector: "#l-savings",
        message: "Slide these rates to estimate how much a lower borrow APY could save you over a year.",
        mood: "curious",
        preferSide: "right",
      },
      {
        id: "vault",
        selector: "#l-vault",
        message: "Before you ever sign, SWITCH runs a live pre-flight check so you see your estimated health factor first.",
        mood: "happy",
        preferSide: "left",
      },
      {
        id: "more",
        selector: "#l-more",
        message: "Here are all the ways you can fund and spend with your vault — borrows, repays, payments, and shared lines.",
        mood: "happy",
        preferSide: "right",
      },
      {
        id: "proof",
        selector: "#l-proof",
        message: "Every receipt here is a real Stellar Testnet transaction — both successes and safe reverts.",
        mood: "proud",
        preferSide: "right",
      },
      {
        id: "cta",
        selector: ".l-cta",
        focusSelector: ".l-cta .l-btn.l-dark, .l-cta a",
        message: "When you're ready, start right here! I'll come along and guide you on the next screen.",
        mood: "happy",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/login")) {
    return [
      {
        id: "login-connect",
        selector: ".auth-card",
        focusSelector: ".auth-card .btn-primary",
        message: "Your wallet isn't connected yet. Tap Connect Varial (formerly Freighter) on Stellar Testnet to continue.",
        mood: "curious",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path === "/proof" || path.startsWith("/app/proof")) {
    return [
      {
        id: "proof-list",
        selector: "section.card",
        message: "Every row here links to a real Stellar Expert ledger receipt — both migrations and safe reverts.",
        mood: "proud",
        preferSide: "right",
      },
    ];
  }

  if (path === "/app") {
    const hasRisk = Boolean(snap.radarAlert || (snap.lowestHf !== null && snap.lowestHf !== undefined && snap.lowestHf < 1.3));
    const firstHref = hasRisk
      ? "/app/switch"
      : snap.hasPositionA === false && snap.hasPositionB === false
        ? "/app/borrow"
        : "/app/switch";
    return [
      {
        id: "app-banner",
        selector: ".banner",
        focusSelector: ".banner .btn",
        message: hasRisk
          ? "Heads up! Pool risk looks cozy — let's check Switch pool or add safety room right here."
          : "Welcome to your dashboard! This card always tracks your live wallet and next best step.",
        mood: hasRisk ? "warning" : "happy",
        preferSide: "right",
        pointAt: true,
      },
      {
        id: "app-qrow",
        selector: `.qrow`,
        focusSelector: `.qrow a[href='${firstHref}']`,
        message:
          firstHref === "/app/borrow"
            ? "No loan open yet — head to Borrow whenever you want to supply XLM and try your first position."
            : "Jump to Switch pool or Compare anytime from these quick actions.",
        mood: "curious",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/app/borrow")) {
    return [
      {
        id: "borrow-form",
        selector: ".app-grid > section.card",
        focusSelector: ".btn-accent",
        message: "Supply XLM collateral and choose a safe USDC borrow amount. Check the live health preview beside it before signing!",
        mood: "curious",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/app/repay")) {
    return [
      {
        id: "repay-form",
        selector: ".app-grid > section.card",
        focusSelector: ".btn-accent",
        message: "Cashflow Shield lets you repay just enough to hit a comfortable health factor while protecting your cash.",
        mood: "happy",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/app/pay")) {
    return [
      {
        id: "pay-form",
        selector: ".app-grid > section.card",
        focusSelector: ".btn-accent",
        message: "Pick a recipient or scan a QR, choose wallet credit or a shared card, and pay in one signature.",
        mood: "happy",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/app/switch")) {
    return [
      {
        id: "switch-form",
        selector: ".app-grid > section.card",
        focusSelector: ".btn-accent",
        message: "Set your minimum health guard and expiry, then move debt and collateral together in one atomic signature.",
        mood: "happy",
        preferSide: "right",
        pointAt: true,
      },
    ];
  }

  if (path.startsWith("/app/cards")) {
    return [
      {
        id: "cards-main",
        selector: ".content .card",
        message: "Delegated credit lines let trusted spenders use capped USDC against your vault — revoke anytime on chain.",
        mood: "neutral",
        preferSide: "right",
      },
    ];
  }

  if (path.startsWith("/app/activity")) {
    return [
      {
        id: "activity-main",
        selector: ".content .card",
        message: "Here's your history of confirmed opens, repays, payments, and switches from this browser.",
        mood: "neutral",
        preferSide: "right",
      },
    ];
  }

  return [];
}

export function answerQuestion(
  input: string,
  path: string,
  snap: MascotAppSnapshot,
  lastText?: string
): GuideReply {
  const q = input.toLowerCase().trim();
  const page = routeLabel(path);

  const avoidRepeat = (reply: GuideReply, alt: string): GuideReply =>
    lastText && reply.text === lastText ? { ...reply, text: alt } : reply;

  if (/guide|tour|walkthrough|show me around/.test(q)) {
    return {
      text: `Follow me! I'll walk around ${page} and sit beside each key section.`,
      mood: "happy",
      startWalkTour: true,
    };
  }

  if (/next|what should i do|start|begin/.test(q)) {
    if (path === "/") {
      return avoidRepeat(
        {
          text: "Start right here — click Launch app to connect Varial (formerly Freighter) on Stellar Testnet!",
          mood: "happy",
          targetSelector: "#l-hero",
          focusSelector: ".l-hero-copy .l-btn.l-dark",
          pointAt: true,
        },
        "When you're ready, tap Launch app right beside me and I'll walk over with you to Wallet connect."
      );
    }
    if (path.startsWith("/login")) {
      return {
        text: "Tap Connect Varial right here. Make sure the extension is unlocked and set to Stellar Testnet!",
        mood: "curious",
        targetSelector: ".auth-card",
        focusSelector: ".auth-card .btn-primary",
        pointAt: true,
      };
    }
    if (snap.radarAlert) {
      return {
        text: "Pool A triggered a risk alert — let's check Switch pool next to move to a safer pool.",
        mood: "warning",
        targetSelector: ".qrow",
        focusSelector: ".qrow a[href='/app/switch']",
        pointAt: true,
      };
    }
    if (snap.hasPositionA === false && snap.hasPositionB === false) {
      return {
        text: "You don't have an open loan yet — head to Borrow right here to deposit XLM and borrow test USDC.",
        mood: "happy",
        targetSelector: ".qrow",
        focusSelector: ".qrow a[href='/app/borrow']",
        pointAt: true,
      };
    }
    return {
      text: "Check your loan health factor here, or open Switch pool if Pool B offers a better rate.",
      mood: "happy",
      targetSelector: ".qrow",
      focusSelector: ".qrow a[href='/app/switch']",
      pointAt: true,
    };
  }

  if (/feature|explain|this page|what is this|where am i/.test(q)) {
    if (path === "/") {
      return {
        text: "Let me walk over to the atomic migration diagram — SWITCH lets you swap Blend pools in a single transaction.",
        mood: "curious",
        targetSelector: "#l-mig",
      };
    }
    return {
      text: `You're on ${page}. Let me sit beside the main area and walk you through it!`,
      mood: "curious",
    };
  }

  if (/how|work|switch|atomic|migrat/.test(q)) {
    return {
      text: "SWITCH borrows a flash amount on Pool B, repays Pool A, moves your XLM collateral, and verifies your min health factor — all inside one Stellar transaction. If any check fails, everything reverts.",
      mood: "proud",
      targetSelector: path === "/" ? "#l-mig" : undefined,
    };
  }

  if (/health|hf|liquidat|safe|risk/.test(q)) {
    const hfLine =
      snap.lowestHf !== undefined && snap.lowestHf !== null
        ? ` Right now your lowest HF is ${snap.lowestHf.toFixed(2)}.`
        : "";
    return {
      text: `Health factor measures how safe your collateral is. Above 1.0 stays safe; keeping it ≥ 1.30 gives comfortable room if prices dip.${hfLine}`,
      mood: snap.lowestHf !== undefined && snap.lowestHf !== null && snap.lowestHf < 1.3 ? "warning" : "neutral",
      targetSelector: path === "/" ? "#l-vault" : undefined,
    };
  }

  if (/wallet|varial|freighter|connect|detect|missing|install/.test(q)) {
    return {
      text: "Freighter was rebranded to Varial! Install or enable the Varial extension, switch it to Stellar Testnet, then click Connect Varial.",
      mood: "curious",
      targetSelector: path.startsWith("/login") ? ".auth-card" : undefined,
      focusSelector: path.startsWith("/login") ? ".auth-card .btn-primary" : undefined,
      pointAt: path.startsWith("/login"),
    };
  }

  if (/credit|card|delegate|sponsor|share/.test(q)) {
    return {
      text: "Delegated credit lines let a trusted wallet spend USDC against your vault collateral up to a cap you set. You can revoke anytime on chain.",
      mood: "happy",
      targetSelector: path === "/" ? "#l-shared" : undefined,
    };
  }

  if (/fee|gas|cost|testnet|real money/.test(q)) {
    return {
      text: "Everything runs on Stellar Testnet — zero real funds! Network fees are tiny, and migrations can even be fee-sponsored.",
      mood: "happy",
    };
  }

  if (/theme|dark|light|fur|black|white|tuxedo|cat/.test(q)) {
    return {
      text: "Meow! I'm a black-and-white tuxedo kitten in light mode and a pure black kitten in dark mode. Switch the theme anytime to see my coat transform!",
      mood: "playful",
    };
  }

  if (/help|stuck|error|fail|revert/.test(q)) {
    return {
      text: "Don't worry — reverted transactions leave your balances untouched. Tell me what you're doing and I'll walk over and show you!",
      mood: "warning",
    };
  }

  if (/hi|hello|hey|meow|who are you|name|mochi/.test(q)) {
    return {
      text: "Meow! I'm Mochi — your little SWITCH companion. I'll stroll around the page with you and show you where everything lives!",
      mood: "playful",
    };
  }

  return avoidRepeat(
    {
      text: `You're on ${page}! Ask "What should I do next?", "Show me around", or "How does switching work?" and I'll walk right over.`,
      mood: "thinking",
    },
    `I'm right here beside you on ${page}! Tap a quick option or ask anything.`
  );
}
