import { useId } from "react";

type CoinChestIllustrationProps = {
  className?: string;
};

/** A small decorative chest mark for the existing coin balance and empty state. */
export default function CoinChestIllustration({ className }: CoinChestIllustrationProps) {
  const id = useId().replace(/:/g, "");
  const gold = `${id}-gold`;
  const goldSide = `${id}-gold-side`;
  const chest = `${id}-chest`;
  const chestSide = `${id}-chest-side`;
  const lid = `${id}-lid`;
  const lidSide = `${id}-lid-side`;
  const shadow = `${id}-shadow`;

  return (
    <svg
      className={className}
      viewBox="0 0 164 116"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gold} x1="36" y1="31" x2="120" y2="88" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFF0BB" />
          <stop offset=".42" stopColor="#E9B953" />
          <stop offset="1" stopColor="#B66B25" />
        </linearGradient>
        <linearGradient id={goldSide} x1="48" y1="42" x2="114" y2="66" gradientUnits="userSpaceOnUse">
          <stop stopColor="#DA9B3B" />
          <stop offset=".48" stopColor="#F4D17D" />
          <stop offset="1" stopColor="#B8792D" />
        </linearGradient>
        <linearGradient id={chest} x1="43" y1="50" x2="119" y2="99" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7250CE" />
          <stop offset=".48" stopColor="#5032A2" />
          <stop offset="1" stopColor="#2B1A66" />
        </linearGradient>
        <linearGradient id={chestSide} x1="114" y1="59" x2="130" y2="91" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4E359C" />
          <stop offset="1" stopColor="#21164F" />
        </linearGradient>
        <linearGradient id={lid} x1="48" y1="17" x2="118" y2="56" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9B7CF0" />
          <stop offset=".48" stopColor="#6848C5" />
          <stop offset="1" stopColor="#382475" />
        </linearGradient>
        <linearGradient id={lidSide} x1="45" y1="28" x2="126" y2="53" gradientUnits="userSpaceOnUse">
          <stop stopColor="#F9D88C" />
          <stop offset=".48" stopColor="#D7A348" />
          <stop offset="1" stopColor="#A7672C" />
        </linearGradient>
        <filter id={shadow} x="15" y="7" width="135" height="106" colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>

      <ellipse cx="82" cy="101" rx="56" ry="8" fill="#5E40B8" opacity=".14" filter={`url(#${shadow})`} />
      <ellipse cx="82" cy="99" rx="48" ry="6" fill="#171133" opacity=".24" />

      {/* Open lid and its quiet brass edging. */}
      <path d="m42 52 5-21c2-10 15-17 35-18h1c20 1 33 8 35 18l5 21-10 7H52l-10-7Z" fill={`url(#${lid})`} stroke="#30216A" strokeWidth="2" />
      <path d="M48 31c2-7 14-12 34-13 19 1 31 6 33 13" stroke="#B9A2F7" strokeWidth="2" strokeLinecap="round" opacity=".74" />
      <path d="m44 49 6 4h64l7-4 2 8-10 6H52l-10-6 2-8Z" fill={`url(#${lidSide})`} />
      <path d="M53 55h58" stroke="#FFF0BD" strokeWidth="1.4" strokeLinecap="round" opacity=".75" />

      {/* A few visible coin stacks, kept graphic and restrained. */}
      <g stroke="#9E692C" strokeWidth="1">
        <path d="M59 57v-9c0-3 7-6 15-6s15 3 15 6v9c0 3-7 6-15 6s-15-3-15-6Z" fill={`url(#${goldSide})`} />
        <ellipse cx="74" cy="48" rx="15" ry="6" fill={`url(#${gold})`} />
        <path d="M91 55v-12c0-3 7-6 15-6s15 3 15 6v12c0 3-7 6-15 6s-15-3-15-6Z" fill={`url(#${goldSide})`} />
        <ellipse cx="106" cy="43" rx="15" ry="6" fill={`url(#${gold})`} />
        <path d="M76 52v-8c0-2 6-4 12-4s12 2 12 4v8c0 2-6 4-12 4s-12-2-12-4Z" fill={`url(#${goldSide})`} />
        <ellipse cx="88" cy="44" rx="12" ry="4.5" fill={`url(#${gold})`} />
      </g>
      <path d="M70 47c2-2 6-3 10-3" stroke="#FFF4CE" strokeLinecap="round" opacity=".78" />
      <path d="M99 42c2-2 5-3 8-3" stroke="#FFF4CE" strokeLinecap="round" opacity=".78" />

      {/* Main chest body. */}
      <path d="M36 57h92l-6 34c-1 6-6 10-12 10H54c-6 0-11-4-12-10l-6-34Z" fill={`url(#${chest})`} stroke="#2C1B68" strokeWidth="2" />
      <path d="M118 58h10l-6 33c-1 6-5 9-11 10l7-43Z" fill={`url(#${chestSide})`} opacity=".92" />
      <path d="M42 61h78" stroke="#A58AF2" strokeWidth="1.5" strokeLinecap="round" opacity=".68" />
      <path d="M45 91c1 5 5 7 10 7h55c5 0 8-2 10-7" stroke="#A88AEF" strokeWidth="1.5" opacity=".56" />

      {/* Brass corner rails and centre clasp. */}
      <path d="M49 59v33M116 59v33" stroke={`url(#${gold})`} strokeWidth="4" strokeLinecap="round" />
      <path d="M82 58v40" stroke={`url(#${gold})`} strokeWidth="7" />
      <path d="M76 70c0-3 2-5 6-5s6 2 6 5v14c0 3-2 5-6 5s-6-2-6-5V70Z" fill={`url(#${gold})`} stroke="#A96D2B" strokeWidth="1.2" />
      <circle cx="82" cy="74" r="2.2" fill="#75451F" />
      <path d="M82 76v4" stroke="#75451F" strokeWidth="1.5" strokeLinecap="round" />

      {/* One loose coin makes the illustration read as a stash, not a wallet. */}
      <g transform="rotate(-18 132 75)">
        <ellipse cx="132" cy="79" rx="8" ry="3" fill="#B7792D" />
        <path d="M124 75v4c0 2 4 4 8 4s8-2 8-4v-4" fill={`url(#${goldSide})`} stroke="#A96D2B" />
        <ellipse cx="132" cy="75" rx="8" ry="3.5" fill={`url(#${gold})`} stroke="#A96D2B" />
        <ellipse cx="132" cy="75" rx="4.5" ry="1.7" stroke="#FFF0BD" strokeWidth=".8" opacity=".82" />
      </g>
      <path d="m29 72 1.3 3.7L34 77l-3.7 1.3L29 82l-1.3-3.7L24 77l3.7-1.3L29 72Z" fill="#A88AF2" opacity=".75" />
    </svg>
  );
}
