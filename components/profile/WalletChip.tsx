"use client";

import Link from "next/link";
import { Gem } from "lucide-react";
import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase/client";

/**
 * The coin balance chip on the profile header — the dock's Coins slot, moved
 * here when the navbar became the five reference tabs (§4). It reads the same
 * `coins` row the premium page does, shows nothing until a number exists
 * (never a flashing zero), and its button goes to /premium, which keeps the
 * whole purchase flow where it was.
 *
 * One accent color, the theme's own elevated card surface, a hairline — it
 * is meant to read as the page's own furniture, not as an ad. Tabular numerals
 * keep the figure from jittering when the balance updates.
 */
export default function WalletChip({ userId }: { userId: string }) {
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from("coins")
          .select("balance")
          .eq("user_id", userId)
          .maybeSingle();
        if (alive && typeof data?.balance === "number") setBalance(data.balance);
      } catch {
        /* A dead network keeps the chip at whatever it last knew. */
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  if (balance === null) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-4 py-3">
      <span
        aria-hidden="true"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[rgba(139,92,246,0.14)]"
      >
        <Gem size={13} className="wallet-chip-icon" />
      </span>
      <span className="text-[15px] font-black leading-none tabular-nums text-[var(--theme-text)]">
        {balance.toLocaleString()}
      </span>
      <span className="text-[10px] font-extrabold uppercase tracking-widest text-[var(--theme-text-muted,var(--theme-text))] opacity-60">
        coins
      </span>
      <Link
        href="/premium"
        aria-label={`Open the coin wallet. Balance ${balance.toLocaleString()} coins`}
        className="wallet-chip-cta ml-auto rounded-full px-3 py-1.5 text-[11px] font-black transition hover:brightness-115"
      >
        Get coins
      </Link>
    </div>
  );
}
