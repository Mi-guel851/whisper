/** One physical vocabulary for all web interaction motion. */
export const SPRING_VARIANTS = {
  snappy: { type: "spring", damping: 60, stiffness: 2400, mass: 0.6 },
  sheet: { type: "spring", damping: 60, stiffness: 2400, mass: 0.6 },
  gentle: { type: "spring", damping: 52, stiffness: 1400, mass: 0.8 },
  morph: { type: "spring", damping: 60, stiffness: 2400, mass: 0.6 },
} as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.86, focus: 1.01, rise: 16, stagger: 0.055 } as const;

export const MOTION_OPACITY = { duration: .07 } as const;
export const MORPH_VISIBILITY = { enter: { duration: .04 }, exit: { duration: .025, delay: .12 } } as const;
