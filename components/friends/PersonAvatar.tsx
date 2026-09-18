"use client";

/**
 * One person's face, with presence.
 *
 * The single place in the hub that renders a generated avatar, for two
 * reasons. The first is the eslint exemption: these are DiceBear URLs, not
 * local assets, and every call site used to carry its own
 * `@next/next/no-img-element` comment. The second is the ring.
 *
 * The ring is what makes this screen read as "social" rather than "settings":
 * a 2px gradient band around a live avatar, in the app's own accent pair, with
 * a surface-coloured gap between the band and the face so it reads as a
 * physical rim rather than a coloured border. Offline faces get the same
 * geometry in a neutral hairline, so the row heights never change — only the
 * colour does. The band is a gradient, which `border-image` cannot animate and
 * `box-shadow` cannot draw; a two-stop conic gradient on a padded wrapper is
 * the cheapest element that renders one correctly on both engines.
 */
export default function PersonAvatar({
  src,
  size = 54,
  online = false,
  ring = true,
  className = "",
}: {
  src: string;
  /** Pixel diameter of the whole thing, ring included. */
  size?: number;
  online?: boolean;
  ring?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`avatar-shell ${ring ? "avatar-ring" : ""} ${className}`}
      data-online={online || undefined}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <span className="avatar-core">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" decoding="async" />
      </span>

      {online && <span className="presence-dot" />}
    </span>
  );
}
