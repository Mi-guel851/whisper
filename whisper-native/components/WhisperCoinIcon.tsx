import React, { useId } from "react";
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from "react-native-svg";

/**
 * The Whisper coin — violet rim, midnight face, the ghost — drawn exactly as
 * the web `components/WhisperCoinIcon.tsx` draws it: same 64-unit box, same
 * gradients, same paths.
 *
 * The gradient ids carry a per-instance suffix. The web copy can reuse fixed
 * ids because every instance defines identical gradients; keeping them unique
 * here costs nothing and survives a future variant.
 */
export function WhisperCoinIcon({ size = 40 }: { size?: number }) {
  const suffix = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const rim = `coinRim${suffix}`;
  const face = `coinFace${suffix}`;
  const ghost = `ghostBody${suffix}`;
  const shine = `coinShine${suffix}`;

  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id={rim} x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#c084fc" />
          <Stop offset="100%" stopColor="#8B5CF6" />
        </LinearGradient>
        <LinearGradient id={face} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor="#1a0b33" />
          <Stop offset="100%" stopColor="#0a0420" />
        </LinearGradient>
        <LinearGradient id={ghost} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor="#ffffff" />
          <Stop offset="100%" stopColor="#7dd3fc" />
        </LinearGradient>
        <RadialGradient id={shine} cx="35%" cy="25%" r="60%">
          <Stop offset="0%" stopColor="#ffffff" stopOpacity={0.35} />
          <Stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
        </RadialGradient>
      </Defs>

      {/* Outer rim */}
      <Circle cx={32} cy={32} r={31} fill={`url(#${rim})`} />

      {/* Inner face */}
      <Circle cx={32} cy={32} r={26} fill={`url(#${face})`} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />

      {/* Ghost body */}
      <Path
        d="M32 14c-7.2 0-13 5.8-13 13v14.5c0 .9 1 1.4 1.7.8l2.4-2.1 2.6 2.3c.5.4 1.2.4 1.7 0l2.6-2.3 2.6 2.3c.5.4 1.2.4 1.7 0l2.6-2.3 2.6 2.3c.5.4 1.2.4 1.7 0l2.4-2.1c.7-.6 1.7-.1 1.7.8V27c0-7.2-5.8-13-13-13z"
        fill={`url(#${ghost})`}
      />

      {/* Eyes */}
      <Circle cx={27} cy={27.5} r={2.4} fill="#0a1a3d" />
      <Circle cx={37} cy={27.5} r={2.4} fill="#0a1a3d" />
      <Circle cx={27.7} cy={26.6} r={0.7} fill="#ffffff" />
      <Circle cx={37.7} cy={26.6} r={0.7} fill="#ffffff" />

      {/* Smile */}
      <Path
        d="M29 32.5c.8 1 2 1.6 3 1.6s2.2-.6 3-1.6"
        stroke="#0a1a3d"
        strokeWidth={1.4}
        strokeLinecap="round"
        fill="none"
      />

      {/* Glossy highlight overlay */}
      <Circle cx={32} cy={32} r={26} fill={`url(#${shine})`} />
    </Svg>
  );
}

export default WhisperCoinIcon;
