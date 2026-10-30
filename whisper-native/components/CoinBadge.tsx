import React from "react";

import { CoinPill } from "@/components/coins/CoinPill";

/**
 * The coin balance, in a pill.
 *
 * KEPT AS A NAME, CHANGED UNDERNEATH.
 * `CoinBadge` is what `app/settings.tsx`, the profile header and the tip sheet
 * already import, so the redesign lives in `components/coins/CoinPill.tsx` —
 * the same primitive the coin store's header and `app/coin-history.tsx` mount —
 * and this stays the app's alias for it. Two coin marks in one app is how you
 * end up with a wallet that looks like three apps.
 *
 * `variant` maps straight onto the pill's sizes: `prominent` is the settings /
 * profile statement (a tappable balance, not a caption), `compact` is the row
 * inside a sheet header. A `label` used to be printed next to the number on the
 * prominent variant; the pill says `COINS` itself now, so the prop is accepted
 * and ignored rather than duplicated — callers keep compiling, and there is one
 * string for the unit instead of two.
 */
function CoinBadgeImpl({
  balance,
  onPress,
  variant = "compact",
  loading = false,
  label: _label,
}: {
  balance: number | null;
  onPress?: () => void;
  variant?: "compact" | "prominent";
  loading?: boolean;
  /** @deprecated The pill carries its own `COINS` unit. Accepted for callers. */
  label?: string;
}) {
  return (
    <CoinPill
      balance={balance}
      loading={loading}
      variant={variant}
      onPress={onPress}
      /* Inside another frosted card (settings' wallet row, the tip sheet's
         header) a second BlurView would sample the same window region twice for
         no visible gain. */
      frost={false}
    />
  );
}

/* MEMOIZED: this component renders on many screens, so a parent state
   tick must not repaint it when its props are unchanged. */
export const CoinBadge = React.memo(CoinBadgeImpl);

export default CoinBadge;
