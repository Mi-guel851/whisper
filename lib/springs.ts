/** One physical vocabulary for all web interaction motion. */
export const SPRING_VARIANTS = {
  snappy: { type: "spring", damping: 18, stiffness: 220, mass: 1 },
  sheet: { type: "spring", damping: 24, stiffness: 260, mass: 1 },
  gentle: { type: "spring", damping: 28, stiffness: 180, mass: 1 },
  morph: { type: "spring", damping: 20, stiffness: 240, mass: 1 },
} as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.85, focus: 1.01, rise: 16, stagger: 0.055 } as const;
