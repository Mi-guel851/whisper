"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { motion, useAnimationControls, useIsPresent, type HTMLMotionProps } from "framer-motion";
import { latestSpringOrigin } from "@/lib/springOrigin";
import { SPRING_VARIANTS, MOTION_DISTANCE, MOTION_OPACITY, MORPH_VISIBILITY } from "@/lib/springs";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";

type RectPose = { x: number; y: number; scaleX: number; scaleY: number };
/** Freeze the initiating control's rect for this presentation. Close/send/input
 * presses must never replace it. Layout can follow the keyboard independently. */
export default function SourceMorphPanel(props: HTMLMotionProps<"section">) {
 const reduced = useSafeReducedMotion(), present = useIsPresent();
 const controls = useAnimationControls();
 const [origin, setOrigin] = useState<RectPose | null>(null);
 const node = useRef<HTMLElement | null>(null), version = useRef(0);
 const prepare = useCallback((panel: HTMLElement) => {
  const source = reduced ? null : latestSpringOrigin();
  const box = panel.getBoundingClientRect(), width = panel.offsetWidth, height = panel.offsetHeight;
  const matrix = new DOMMatrixReadOnly(getComputedStyle(panel).transform);
  const pose = source && width && height ? {
   x: source.x + source.width / 2 - box.x - box.width / 2 + matrix.m41,
   y: source.y + source.height / 2 - box.y - box.height / 2 + matrix.m42,
   scaleX: Math.max(.02, source.width / width), scaleY: Math.max(.02, source.height / height),
  } : null;
  setOrigin(pose);
  controls.set({ x: 0, y: 0, scale: reduced || pose ? 1 : MOTION_DISTANCE.modal, scaleX: 1, scaleY: 1, ...pose, opacity: 0 });
  void controls.start({ x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1,
   transition: reduced ? { ...MOTION_OPACITY } : { ...SPRING_VARIANTS.morph, opacity: MORPH_VISIBILITY.enter } });
 }, [controls, reduced]);
 const latest = useRef(prepare);
 useLayoutEffect(() => { latest.current = prepare; }, [prepare]);
 const attach = useCallback((panel: HTMLElement | null) => {
  node.current = panel; const ticket = ++version.current;
  if (panel) queueMicrotask(() => { if (ticket === version.current && node.current === panel) latest.current(panel); });
 }, []);
 useLayoutEffect(() => { if (reduced && present) controls.set({ x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1 }); }, [reduced, present, controls]);
 const exit = reduced ? { opacity: 0 } : origin ? { ...origin, scale: 1, opacity: 0 } : { scale: MOTION_DISTANCE.modal, opacity: 0 };
 return <motion.section {...props} ref={attach} initial={{ opacity: 0 }} animate={controls}
  exit={{ ...exit, transition: reduced ? { ...MOTION_OPACITY } : { ...SPRING_VARIANTS.morph, opacity: MORPH_VISIBILITY.exit } }}
  aria-hidden={!present} inert={!present} style={{ ...props.style, transformOrigin: "center" }} />;
}
