"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import WhisperCoinIcon from "@/components/WhisperCoinIcon";
import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase/client";
import CoinChestIllustration from "@/components/profile/CoinChestIllustration";

/**
 * The existing coin balance on the owner's profile. The balance query and
 * /premium destination are intentionally unchanged; the chest is decorative.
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
    <div className="own-profile-coins">
      <div className="own-profile-coins-copy">
        {/* The same coin the header pill and the package cards draw, on the same
            gradient well — one mark for one currency, across three surfaces. */}
        <span className="own-profile-coins-gem" aria-hidden="true">
          <WhisperCoinIcon size={20} />
        </span>
        <div className="own-profile-coins-detail">
          <div className="own-profile-coins-balance">
            <span className="own-profile-coins-number tabular-nums">{balance.toLocaleString()}</span>
            <span className="own-profile-coins-label">coins</span>
          </div>
          <Link
            href="/premium"
            aria-label={`Open the coin wallet. Balance ${balance.toLocaleString()} coins`}
            className="own-profile-coins-cta"
          >
            Get coins <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
      <CoinChestIllustration className="own-profile-coins-art" />
    </div>
  );
}
