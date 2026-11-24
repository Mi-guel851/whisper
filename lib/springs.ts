/** One physical vocabulary for all web interaction motion. */
export const SPRING_VARIANTS = {
  snappy: { type: "spring", damping: 38, stiffness: 900, mass: 0.8 },
  sheet: { type: "spring", damping: 38, stiffness: 900, mass: 0.8 },
  gentle: { type: "spring", damping: 36, stiffness: 520, mass: 1 },
  morph: { type: "spring", damping: 38, stiffness: 900, mass: 0.8 },
} as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.96, focus: 1.01, rise: 16, stagger: 0.055 } as const;
