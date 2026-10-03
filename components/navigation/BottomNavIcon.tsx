import { useId } from "react";

export type BottomNavIconName = "home" | "discover" | "inbox" | "whispers" | "profile" | "coins";

type BottomNavIconProps = {
  name: BottomNavIconName;
};

/**
 * Small, shared 3D glyph set for the primary bottom dock. Each symbol uses the
 * same shaded ceramic/glass material, bevel, extrusion and highlight treatment;
 * the dock supplies the active and inactive palettes through CSS variables.
 */
export default function BottomNavIcon({ name }: BottomNavIconProps) {
  const id = `bottom-nav-${name}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const face = `url(#${id}-face)`;
  const depth = `url(#${id}-depth)`;
  const detail = `url(#${id}-detail)`;
  const rim = `url(#${id}-rim)`;
  const shine = `url(#${id}-shine)`;

  const homePath =
    "M5.1 14.2 14.8 6.3a1.9 1.9 0 0 1 2.4 0l9.7 7.9c.9.7.4 2.2-.8 2.2h-1.4v8.7c0 1-.8 1.8-1.8 1.8H9.1c-1 0-1.8-.8-1.8-1.8v-8.7H5.9c-1.2 0-1.7-1.5-.8-2.2Z";
  const chatPath =
    "M8.2 6.6h15.6a4.2 4.2 0 0 1 4.2 4.2v7.4a4.2 4.2 0 0 1-4.2 4.2h-6.5l-5.6 4a1.5 1.5 0 0 1-2.4-1.2v-2.8h-1A4.2 4.2 0 0 1 4.1 18v-7.2a4.2 4.2 0 0 1 4.1-4.2Z";
  const ghostPath =
    "M16 4.1c-5.5 0-9.2 4.2-9.2 9.6v12.2c0 .9 1 1.4 1.8.9l2.6-1.9a1.3 1.3 0 0 1 1.5.1l2.4 1.7a1.5 1.5 0 0 0 1.8 0l2.4-1.7a1.3 1.3 0 0 1 1.5-.1l2.6 1.9c.8.5 1.8 0 1.8-.9V13.7c0-5.4-3.7-9.6-9.2-9.6Z";
  const profileBodyPath =
    "M16 15.3c-6.1 0-10.6 3.3-10.6 8.1v.4c0 1.4 1.1 2.5 2.5 2.5h16.2c1.4 0 2.5-1.1 2.5-2.5v-.4c0-4.8-4.5-8.1-10.6-8.1Z";

  return (
    <svg
      className={`bottom-nav-glyph bottom-nav-glyph--${name}`}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-face`} x1="5" y1="3" x2="27" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--nav-icon-top, #e8f9ff)" />
          <stop offset="0.48" stopColor="var(--nav-icon-mid, #8295ce)" />
          <stop offset="1" stopColor="var(--nav-icon-low, #4b5c91)" />
        </linearGradient>
        <linearGradient id={`${id}-depth`} x1="8" y1="5" x2="24" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--nav-icon-depth-top, #697aa9)" />
          <stop offset="1" stopColor="var(--nav-icon-depth, #2d3657)" />
        </linearGradient>
        <linearGradient id={`${id}-detail`} x1="10" y1="10" x2="22" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--nav-icon-detail-top, #697aa9)" />
          <stop offset="1" stopColor="var(--nav-icon-detail, #303958)" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="6" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--nav-icon-rim, rgba(255,255,255,.72))" />
          <stop offset="1" stopColor="var(--nav-icon-rim-low, rgba(255,255,255,.2))" />
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="7" y1="5" x2="22" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--nav-icon-shine, rgba(255,255,255,.9))" />
          <stop offset="1" stopColor="var(--nav-icon-shine-low, rgba(255,255,255,.12))" />
        </linearGradient>
      </defs>

      {name === "home" && (
        <g className="bottom-nav-glyph-art">
          <path d={homePath} transform="translate(0 1.15)" fill={depth} />
          <path d={homePath} fill={face} stroke={rim} strokeWidth="0.8" strokeLinejoin="round" />
          <path
            d="m7.4 14.2 7.5-6.1a1.8 1.8 0 0 1 2.3 0l7.4 6"
            fill="none"
            stroke={shine}
            strokeWidth="1.05"
            strokeLinecap="round"
          />
          <path
            d="M13.2 27v-5.2a2.2 2.2 0 0 1 2.2-2.2h1.2a2.2 2.2 0 0 1 2.2 2.2V27Z"
            fill={detail}
            stroke={rim}
            strokeWidth="0.65"
            strokeLinejoin="round"
          />
          <path d="M14.2 21.5v4.6" fill="none" stroke={shine} strokeWidth="0.65" strokeLinecap="round" />
        </g>
      )}

      {name === "discover" && (
        <g className="bottom-nav-glyph-art">
          <circle cx="16" cy="16" r="10.75" transform="translate(0 1.15)" fill={depth} />
          <circle cx="16" cy="15.9" r="10.55" fill={face} stroke={rim} strokeWidth="0.8" />
          <circle cx="16" cy="15.9" r="7.8" fill="none" stroke={shine} strokeWidth="0.65" opacity="0.58" />
          <path d="m22.4 8.2-4.3 9.9-10.5 5 4.4-9.9Z" fill={detail} stroke={rim} strokeWidth="0.65" strokeLinejoin="round" />
          <path d="m22.4 8.2-4.3 9.9-5.9-4.9Z" fill={face} />
          <path d="m18.1 18.1-10.5 5 4.6-9.9Z" fill={depth} opacity="0.86" />
          <path d="m20.1 10.7-3 6.7" fill="none" stroke={shine} strokeWidth="0.8" strokeLinecap="round" />
          <circle cx="15.9" cy="15.9" r="1.15" fill="var(--nav-icon-rim, #fff)" />
        </g>
      )}

      {name === "inbox" && (
        <g className="bottom-nav-glyph-art">
          <path d={chatPath} transform="translate(0 1.15)" fill={depth} />
          <path d={chatPath} fill={face} stroke={rim} strokeWidth="0.8" strokeLinejoin="round" />
          <path d="M8.5 8.2h14.9c1.25 0 2.3.7 2.7 1.8" fill="none" stroke={shine} strokeWidth="0.9" strokeLinecap="round" />
          <circle cx="11" cy="14.8" r="1.15" fill="var(--nav-icon-ink, #263452)" />
          <circle cx="16" cy="14.8" r="1.15" fill="var(--nav-icon-ink, #263452)" />
          <circle cx="21" cy="14.8" r="1.15" fill="var(--nav-icon-ink, #263452)" />
          <path d="M10.65 14.45a.42.42 0 0 1 .42-.32" fill="none" stroke={shine} strokeWidth="0.45" strokeLinecap="round" />
          <path d="M15.65 14.45a.42.42 0 0 1 .42-.32" fill="none" stroke={shine} strokeWidth="0.45" strokeLinecap="round" />
          <path d="M20.65 14.45a.42.42 0 0 1 .42-.32" fill="none" stroke={shine} strokeWidth="0.45" strokeLinecap="round" />
        </g>
      )}

      {name === "whispers" && (
        <g className="bottom-nav-glyph-art">
          <path d={ghostPath} transform="translate(0 1.15)" fill={depth} />
          <path d={ghostPath} fill={face} stroke={rim} strokeWidth="0.8" strokeLinejoin="round" />
          <path d="M10 11.4c.7-2.6 2.8-4.4 5.5-4.7" fill="none" stroke={shine} strokeWidth="1" strokeLinecap="round" />
          <ellipse cx="12.7" cy="14.6" rx="1" ry="1.45" fill="var(--nav-icon-ink, #263452)" />
          <ellipse cx="19.3" cy="14.6" rx="1" ry="1.45" fill="var(--nav-icon-ink, #263452)" />
          <circle cx="12.45" cy="14.2" r="0.34" fill={shine} />
          <circle cx="19.05" cy="14.2" r="0.34" fill={shine} />
        </g>
      )}

      {name === "profile" && (
        <g className="bottom-nav-glyph-art">
          <path d={profileBodyPath} transform="translate(0 1.15)" fill={depth} />
          <circle cx="16" cy="10.8" r="5.15" transform="translate(0 1.15)" fill={depth} />
          <path d={profileBodyPath} fill={face} stroke={rim} strokeWidth="0.8" strokeLinejoin="round" />
          <path d="M16 5.65a5.15 5.15 0 1 1 0 10.3 5.15 5.15 0 0 1 0-10.3Z" fill={face} stroke={rim} strokeWidth="0.8" />
          <path d="M13.1 8.5c.7-.9 1.6-1.35 2.9-1.4" fill="none" stroke={shine} strokeWidth="0.9" strokeLinecap="round" />
          <path d="M8.25 24.9c.55-3.1 3.5-5.45 7.75-5.85" fill="none" stroke={shine} strokeWidth="0.8" strokeLinecap="round" />
        </g>
      )}

      {name === "coins" && (
        <g className="bottom-nav-glyph-art">
          <circle cx="16" cy="15.7" r="10.7" transform="translate(0 1.15)" fill={depth} />
          <circle cx="16" cy="15.7" r="10.5" fill={face} stroke={rim} strokeWidth="0.8" />
          <circle cx="16" cy="15.7" r="8.05" fill="none" stroke={shine} strokeWidth="0.65" opacity="0.64" />
          <path d="M9.25 11.2a8.1 8.1 0 0 1 5.2-3.35" fill="none" stroke={shine} strokeWidth="0.9" strokeLinecap="round" />
          <path d="m16 9.6 5 4.05-5 8.55-5-8.55Z" fill={detail} stroke={rim} strokeWidth="0.7" strokeLinejoin="round" />
          <path d="m11 13.65 5 1.95v6.6Z" fill={face} opacity="0.88" />
          <path d="m21 13.65-5 1.95v6.6Z" fill={depth} opacity="0.82" />
          <path d="m12.7 12.3 3.3-2.7 3.3 2.7" fill="none" stroke={shine} strokeWidth="0.75" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
