import Svg, { Path } from "react-native-svg";

/**
 * The Google `G`, as the brand draws it.
 *
 * Ported path-for-path from the website's `components/auth/GoogleMark.tsx` —
 * the same four shapes and the same four fills (#FFC107, #FF3D00, #4CAF50,
 * #1976D2) on the same 48×48 viewBox. `components/GoogleButton.tsx` used to
 * approximate the mark with five coloured Views; this is the real thing, drawn
 * with `react-native-svg`, which the app already bundles for the chat wallpaper.
 *
 * Brand art is not something to paraphrase: a mis-shaped `G` on a "Continue with
 * Google" button reads as a phishing screen, which is the one thing an auth
 * button must never do.
 */
export function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" aria-hidden={true}>
      <Path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.4 29.3 35 24 35c-6.1 0-11-4.9-11-11s4.9-11 11-11c2.8 0 5.3 1 7.3 2.7l6-6C33.6 6.1 29 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z"
      />
      <Path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c2.8 0 5.3 1 7.3 2.7l6-6C33.6 6.1 29 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <Path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.3 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.6 39.6 16.2 44 24 44z"
      />
      <Path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C40.9 36.1 44 30.6 44 24c0-1.2-.1-2.4-.4-3.5z"
      />
    </Svg>
  );
}

export default GoogleMark;
