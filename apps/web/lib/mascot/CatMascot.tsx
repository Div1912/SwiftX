"use client";
import { usePathname } from "next/navigation";
import { WalkingCat } from "./WalkingCat";

/** The guide cat stays off onboarding and the passkey wallet, where it sat on top of the buttons. */
export function CatMascot() {
  const path = usePathname();
  return path === "/login" || path === "/wallet" ? null : <WalkingCat />;
}
