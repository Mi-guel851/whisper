import React from "react";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  Stop,
} from "react-native-svg";

/**
 * THE COIN CHEST — the web's `components/profile/CoinChestIllustration.tsx`,
 * ported path for path.
 *
 * It is the mark on the empty ledger and the profile's coin card, drawn once in
 * each client because the two runtimes cannot share a component: the web one is
 * an `<svg>` element, this is `react-native-svg`. The geometry, the six
 * gradients and the brass-and-violet palette are copied verbatim so the two apps
 * do not grow two different chests.
 *
 * TWO DELIBERATE OMISSIONS
 *
 *   1. The blurred contact shadow. The web SVG runs the first ellipse through
 *      `feGaussianBlur`, which react-native-svg does not implement on Android;
 *      the sharp second ellipse stays, and the soft one is dropped rather than
 *      replaced by a filter that would silently render nothing.
 *   2. Nothing else. Every path, stroke and stop is the web's.
 *
 * Sized by `width` (the viewBox is 164 × 116), so a caller asks for 88 and gets
 * the web empty-state's 88.
 */
export function CoinChestIllustration({ width = 164 }: { width?: number }) {
  const height = (width * 116) / 164;
  /* Static, unique-per-tree ids: two chests on one screen would otherwise share
     the first gradient definition, and RN SVG resolves by id. */
  const ids = React.useMemo(
    () => ({
      gold: "chest-gold",
      goldSide: "chest-gold-side",
      chest: "chest-body",
      chestSide: "chest-body-side",
      lid: "chest-lid",
      lidSide: "chest-lid-side",
    }),
    []
  );

  return (
    <Svg width={width} height={height} viewBox="0 0 164 116" fill="none" aria-hidden>
      <Defs>
        <LinearGradient id={ids.gold} x1="36" y1="31" x2="120" y2="88" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#FFF0BB" />
          <Stop offset="0.42" stopColor="#E9B953" />
          <Stop offset="1" stopColor="#B66B25" />
        </LinearGradient>
        <LinearGradient id={ids.goldSide} x1="48" y1="42" x2="114" y2="66" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#DA9B3B" />
          <Stop offset="0.48" stopColor="#F4D17D" />
          <Stop offset="1" stopColor="#B8792D" />
        </LinearGradient>
        <LinearGradient id={ids.chest} x1="43" y1="50" x2="119" y2="99" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#7250CE" />
          <Stop offset="0.48" stopColor="#5032A2" />
          <Stop offset="1" stopColor="#2B1A66" />
        </LinearGradient>
        <LinearGradient id={ids.chestSide} x1="114" y1="59" x2="130" y2="91" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#4E359C" />
          <Stop offset="1" stopColor="#21164F" />
        </LinearGradient>
        <LinearGradient id={ids.lid} x1="48" y1="17" x2="118" y2="56" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#9B7CF0" />
          <Stop offset="0.48" stopColor="#6848C5" />
          <Stop offset="1" stopColor="#382475" />
        </LinearGradient>
        <LinearGradient id={ids.lidSide} x1="45" y1="28" x2="126" y2="53" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#F9D88C" />
          <Stop offset="0.48" stopColor="#D7A348" />
          <Stop offset="1" stopColor="#A7672C" />
        </LinearGradient>
      </Defs>

      <Ellipse cx="82" cy="99" rx="48" ry="6" fill="#171133" opacity={0.24} />

      {/* Open lid and its quiet brass edging. */}
      <Path d="m42 52 5-21c2-10 15-17 35-18h1c20 1 33 8 35 18l5 21-10 7H52l-10-7Z" fill={`url(#${ids.lid})`} stroke="#30216A" strokeWidth={2} />
      <Path d="M48 31c2-7 14-12 34-13 19 1 31 6 33 13" stroke="#B9A2F7" strokeWidth={2} strokeLinecap="round" opacity={0.74} />
      <Path d="m44 49 6 4h64l7-4 2 8-10 6H52l-10-6 2-8Z" fill={`url(#${ids.lidSide})`} />
      <Path d="M53 55h58" stroke="#FFF0BD" strokeWidth={1.4} strokeLinecap="round" opacity={0.75} />

      {/* A few visible coin stacks, kept graphic and restrained. */}
      <G stroke="#9E692C" strokeWidth={1}>
        <Path d="M59 57v-9c0-3 7-6 15-6s15 3 15 6v9c0 3-7 6-15 6s-15-3-15-6Z" fill={`url(#${ids.goldSide})`} />
        <Ellipse cx="74" cy="48" rx="15" ry="6" fill={`url(#${ids.gold})`} />
        <Path d="M91 55v-12c0-3 7-6 15-6s15 3 15 6v12c0 3-7 6-15 6s-15-3-15-6Z" fill={`url(#${ids.goldSide})`} />
        <Ellipse cx="106" cy="43" rx="15" ry="6" fill={`url(#${ids.gold})`} />
        <Path d="M76 52v-8c0-2 6-4 12-4s12 2 12 4v8c0 2-6 4-12 4s-12-2-12-4Z" fill={`url(#${ids.goldSide})`} />
        <Ellipse cx="88" cy="44" rx="12" ry="4.5" fill={`url(#${ids.gold})`} />
      </G>
      <Path d="M70 47c2-2 6-3 10-3" stroke="#FFF4CE" strokeLinecap="round" opacity={0.78} />
      <Path d="M99 42c2-2 5-3 8-3" stroke="#FFF4CE" strokeLinecap="round" opacity={0.78} />

      {/* Main chest body. */}
      <Path d="M36 57h92l-6 34c-1 6-6 10-12 10H54c-6 0-11-4-12-10l-6-34Z" fill={`url(#${ids.chest})`} stroke="#2C1B68" strokeWidth={2} />
      <Path d="M118 58h10l-6 33c-1 6-5 9-11 10l7-43Z" fill={`url(#${ids.chestSide})`} opacity={0.92} />
      <Path d="M42 61h78" stroke="#A58AF2" strokeWidth={1.5} strokeLinecap="round" opacity={0.68} />
      <Path d="M45 91c1 5 5 7 10 7h55c5 0 8-2 10-7" stroke="#A88AEF" strokeWidth={1.5} opacity={0.56} />

      {/* Brass corner rails and centre clasp. */}
      <Path d="M49 59v33M116 59v33" stroke={`url(#${ids.gold})`} strokeWidth={4} strokeLinecap="round" />
      <Path d="M82 58v40" stroke={`url(#${ids.gold})`} strokeWidth={7} />
      <Path d="M76 70c0-3 2-5 6-5s6 2 6 5v14c0 3-2 5-6 5s-6-2-6-5V70Z" fill={`url(#${ids.gold})`} stroke="#A96D2B" strokeWidth={1.2} />
      <Circle cx="82" cy="74" r="2.2" fill="#75451F" />
      <Path d="M82 76v4" stroke="#75451F" strokeWidth={1.5} strokeLinecap="round" />

      {/* One loose coin makes the illustration read as a stash, not a wallet. */}
      <G transform="rotate(-18 132 75)">
        <Ellipse cx="132" cy="79" rx="8" ry="3" fill="#B7792D" />
        <Path d="M124 75v4c0 2 4 4 8 4s8-2 8-4v-4" fill={`url(#${ids.goldSide})`} stroke="#A96D2B" />
        <Ellipse cx="132" cy="75" rx="8" ry="3.5" fill={`url(#${ids.gold})`} stroke="#A96D2B" />
        <Ellipse cx="132" cy="75" rx="4.5" ry="1.7" stroke="#FFF0BD" strokeWidth={0.8} opacity={0.82} />
      </G>
      <Path d="m29 72 1.3 3.7L34 77l-3.7 1.3L29 82l-1.3-3.7L24 77l3.7-1.3L29 72Z" fill="#A88AF2" opacity={0.75} />
    </Svg>
  );
}

export default CoinChestIllustration;
