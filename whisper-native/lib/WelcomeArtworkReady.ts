import { createContext, useContext } from "react";

/** The welcome route reports when its layout and both image layers (or a
 * complete fallback) have been displayed. The root keeps the launch overlay until then, subject to
 * its existing hard startup ceiling. `visible` holds the orbit at the
 * reference angle until the splash has fully faded away. */
export const WelcomeArtworkReady = createContext<{ reportReady: () => void; visible: boolean }>({
  reportReady: () => {},
  visible: true,
});

export function useWelcomeArtwork() {
  return useContext(WelcomeArtworkReady);
}
