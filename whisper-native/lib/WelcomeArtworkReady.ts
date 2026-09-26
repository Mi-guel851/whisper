import { createContext, useContext } from "react";

/** The first route reports when its local JPG layers have actually decoded.
 * The root leaves the boot artwork in front until then. `visible` also prevents
 * the people orbit from rotating unseen behind the splash, so its first frame
 * matches the supplied image exactly. */
export const WelcomeArtworkReady = createContext<{ reportReady: () => void; visible: boolean }>({
  reportReady: () => {},
  visible: true,
});

export function useWelcomeArtwork() {
  return useContext(WelcomeArtworkReady);
}
