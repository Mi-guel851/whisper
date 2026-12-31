"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { COIN_NAME, COIN_UNIT } from "@/lib/coins";
import { supabase } from "@/lib/supabase/client";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import WhisperCoinIcon from "@/components/WhisperCoinIcon";

/**
 * The coin balance, as it rides a header.
 *
 * WHY THIS IS ONE COMPONENT AND NOT TWO MARKUPS
 * The wallet number used to exist only as the big chip on the profile page and
 * as a paragraph inside the coin store — so every other surface that wanted to
 * show "you have money here" invented its own, and none of them agreed. This is
 * the primitive: coin mark on the left, grouped number in the middle, `COINS` on
 * the right, on the brand gradient with a soft glow behind it. Tap goes to the
 * store. The styles live in `app/premium/coins.css` under `.coin-pill` (scoped to
 * `.coins-page` for the wallet's own tokens) and in `app/globals.css` for the
 * profile-page header variant, both of which read `--brand-*`.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * `CoinPill` itself does not fetch — a presentational pill that quietly issued
 * its own query per mount would put a round trip in front of paint on every
 * header, in every app, whether or not the person ever opens a wallet. Callers
 * that already have the number (the coin store, the profile chest) pass it; a
 * header that starts from nothing uses `useCoinBalance` below, which is the one
 * place the read is allowed to live so the three headers share a query and a
 * realtime subscription instead of each inventing one.
 *
 * `formatCoins` on the native side is the same promise: always exact, thousands
 * separated, never abbreviated — `1.2K` is a follow count, not a bank balance.
 */
export function useCoinBalance(userId: string | null | undefined) {
  const [snapshot, setSnapshot] = useState<{ userId: string | null | undefined; balance: number | null }>(
    () => ({
      userId,
      balance: userId ? peekSwr<number>(swrKey(userId, "coin-balance"))?.value ?? null : null,
    }),
  );

  useEffect(() => {
    if (!userId) {
      return;
    }
    let alive = true;
    const read = async (force = false) => {
      const cached = peekSwr<number>(swrKey(userId, "coin-balance"));
      if (!force && cached && swrFresh(cached, "list")) {
        if (alive) setSnapshot({ userId, balance: cached.value });
        return;
      }
      const { data } = await supabase
        .from("coins")
        .select("balance")
        .eq("user_id", userId)
        .maybeSingle<{ balance: number }>();
      if (typeof data?.balance === "number") {
        writeSwr(swrKey(userId, "coin-balance"), data.balance);
        if (alive) setSnapshot({ userId, balance: data.balance });
      }
    };
    void read();
    /* Live, not a snapshot: the same `wallet:${userId}` channel the coin store
       and the profile chest subscribe to, so a purchase on another device moves
       the number in this header too. */
    const channel = supabase
      .channel(`wallet:${userId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "coins", filter: `user_id=eq.${userId}` },
        () => void read(true)
      )
      .subscribe();
    return () => {
      alive = false;
      supabase.removeChannel(channel);
    };
  }, [userId]);

  return snapshot.userId === userId ? snapshot.balance : null;
}

export default function CoinPill({
  balance,
  loading = false,
  href = "/coins",
  className = "",
  ariaLabel,
}: {
  balance: number | null | undefined;
  /** Renders the number slot at its own width with a dimmed placeholder, so a
   *  header does not jump when the wallet query lands. */
  loading?: boolean;
  href?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const amount = Number(balance) || 0;
  return (
    <Link
      href={href}
      className={`coin-pill${className ? ` ${className}` : ""}${loading ? " coin-pill-loading" : ""}`}
      aria-label={
        ariaLabel ??
        (loading ? `Loading ${COIN_NAME} balance` : `${amount.toLocaleString()} ${COIN_UNIT}. Go to the coin store.`)
      }
    >
      <span className="coin-pill-icon" aria-hidden="true">
        <WhisperCoinIcon size={13} />
      </span>
      <span className="coin-pill-number">{loading ? "—" : amount.toLocaleString()}</span>
      <span className="coin-pill-unit">{COIN_UNIT}</span>
    </Link>
  );
}
