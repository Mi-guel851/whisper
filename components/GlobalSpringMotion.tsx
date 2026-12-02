"use client";
import { useEffect, type ReactNode } from "react";
import { MotionConfig } from "framer-motion";
import { MOTION_DISTANCE, SPRING_VARIANTS } from "@/lib/springs";
import { rememberSpringOrigin } from "@/lib/springOrigin";
const SELECTOR = 'button, a[href], [role="button"], [role="tab"], summary, [data-spring-press]';
/** Sample the token's physical response once; the compositor plays the frames.
 * CSS `scale` is independent of `transform`: dock positioning, Framer layout
 * projections, drags and existing rotations are never overwritten. */
function frames(from: number, to: number, preset = SPRING_VARIANTS.snappy) {
 const omega = Math.sqrt(preset.stiffness / preset.mass), zeta = preset.damping / (2 * Math.sqrt(preset.stiffness * preset.mass));
 return Array.from({ length: 19 }, (_, i) => {
  const t = i / 60, wd = omega * Math.sqrt(Math.max(0.0001, 1 - zeta * zeta));
  const residual = Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + zeta * omega / wd * Math.sin(wd * t));
  return i === 18 ? to : to + (from - to) * residual;
 });
}
export default function GlobalSpringMotion({ children }: { children: ReactNode }) {
 useEffect(() => {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const active = new Map<HTMLElement, Animation>();
  const iconAnimations = new Set<Animation>();
  const baselines = new WeakMap<HTMLElement, number>();
  const inlineBaselines = new WeakMap<HTMLElement, { value: string; priority: string }>();
  let pressed: HTMLElement | null = null;
  const restoreScale = (el: HTMLElement) => {
   const baseline = inlineBaselines.get(el);
   if (baseline?.value) el.style.setProperty("scale", baseline.value, baseline.priority);
   else el.style.removeProperty("scale");
   inlineBaselines.delete(el);
   baselines.delete(el);
  };
  const pick = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>(SELECTOR) : null;
  const enabled = (el: HTMLElement) => !media.matches && !el.closest('[inert], [aria-disabled="true"], [data-spring-disabled]') && !(el instanceof HTMLButtonElement && el.disabled);
  const play = (el: HTMLElement, to: number) => {
   if (!enabled(el) || !el.animate) return;
   const from = parseFloat(getComputedStyle(el).scale) || 1;
   if (!inlineBaselines.has(el)) inlineBaselines.set(el, { value: el.style.getPropertyValue("scale"), priority: el.style.getPropertyPriority("scale") });
   const previous = active.get(el);
   el.style.setProperty("scale", String(from));
   active.delete(el);
   previous?.cancel();
   const animation = el.animate({ scale: frames(from, to).map(String) }, { duration: 300, fill: "forwards" });
   active.set(el, animation);
   animation.onfinish = () => { if (active.get(el) !== animation) return; active.delete(el); animation.cancel(); if (pressed === el) el.style.scale = String(to); else restoreScale(el); };
  };
  const down = (event: PointerEvent | KeyboardEvent) => {
   if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true]")) return;
   if (event instanceof PointerEvent && (!event.isPrimary || event.button !== 0)) return;
   if (event instanceof KeyboardEvent && (event.repeat || !["Enter", " "].includes(event.key))) return;
   const el = pick(event.target); if (!el || !enabled(el)) return;
   if (pressed && pressed !== el) release();
   pressed = el; rememberSpringOrigin(el);
   const base = parseFloat(getComputedStyle(el).scale) || 1; baselines.set(el, base);
   play(el, base * ((el.getAttribute("role") === "tab" || el.classList.contains("app-tabbar-item")) ? MOTION_DISTANCE.tabPress : MOTION_DISTANCE.press));
  };
  const release = () => { const el = pressed; pressed = null; if (el) play(el, baselines.get(el) ?? 1); };
  const focus = (event: FocusEvent) => {
   const input = event.target; if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) || media.matches) return;
   const frame = input.closest<HTMLElement>('.auth-input-wrap, [data-spring-field]');
   if (frame) play(frame, MOTION_DISTANCE.focus);
  };
  const blur = (event: FocusEvent) => { if (event.target instanceof Element) { const frame = event.target.closest<HTMLElement>('.auth-input-wrap, [data-spring-field]'); if (frame) play(frame, 1); } };
  const reset = () => { pressed = null; for (const animation of iconAnimations) animation.cancel(); iconAnimations.clear(); for (const [el, a] of active) { a.cancel(); restoreScale(el); } active.clear(); };
  const reactions = new MutationObserver(records => {
   if (media.matches) return;
   for (const record of records) {
    const el = record.target; if (!(el instanceof HTMLElement) || !enabled(el)) continue;
    const like = el.getAttribute("aria-pressed") === "true" && /(^|\s)(like|unlike)(\s|$)/i.test(el.getAttribute("aria-label") ?? "");
    const tab = el.getAttribute("aria-selected") === "true" && el.getAttribute("role") === "tab" || el.getAttribute("aria-current") === "page";
    if (!like && !tab) continue;
    const icon = el.querySelector<SVGElement>("svg"); if (!icon?.animate) continue;
    const peak = like ? MOTION_DISTANCE.likePeak : MOTION_DISTANCE.tabPeak;
    const outward = frames(1, peak).slice(0, 7), inward = frames(outward[outward.length - 1], 1);
    const animation = icon.animate({ scale: [...outward, ...inward].map(String), rotate: like ? [...outward, ...inward].map(value => `${(value - 1) / (peak - 1) * MOTION_DISTANCE.likeRotation}deg`) : ["0deg", "0deg"] }, { duration: 400 });
    iconAnimations.add(animation);
    animation.onfinish = () => { iconAnimations.delete(animation); animation.cancel(); };
   }
  });
  reactions.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-pressed", "aria-selected", "aria-current"] });
  document.addEventListener("pointerdown", down, true); document.addEventListener("pointerup", release, true); document.addEventListener("pointercancel", release, true);
  document.addEventListener("keydown", down, true); document.addEventListener("keyup", release, true);
  document.addEventListener("focusin", focus, true); document.addEventListener("focusout", blur, true); window.addEventListener("blur", reset); media.addEventListener("change", reset);
  return () => { reactions.disconnect(); reset(); document.removeEventListener("pointerdown", down, true); document.removeEventListener("pointerup", release, true); document.removeEventListener("pointercancel", release, true); document.removeEventListener("keydown", down, true); document.removeEventListener("keyup", release, true); document.removeEventListener("focusin", focus, true); document.removeEventListener("focusout", blur, true); window.removeEventListener("blur", reset); media.removeEventListener("change", reset); };
 }, []);
 return <MotionConfig reducedMotion="user" transition={SPRING_VARIANTS.snappy}>{children}</MotionConfig>;
}
