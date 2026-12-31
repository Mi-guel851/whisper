"use client";
// AnalyticsCard.tsx


import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import SectionLoadingBar from "./SectionLoadingBar";
import GlassPanel from "./GlassPanel";

export default function AnalyticsCard() {
  const [stats, setStats] = useState({ messages: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const session = await getCachedSession();

      if (!session) {
        setLoading(false);
        return;
      }

      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", session.user.id);

      setStats({ messages: count || 0 });
      setLoading(false);
    }

    load();
  }, []);

  return (
    <GlassPanel className="rounded-3xl p-6">
      <SectionLoadingBar loading={loading} />

      <h2 className="text-xl font-bold text-white">Your Analytics</h2>
      <div className="mt-4 text-gray-300">Total Messages Received:</div>
      <div className="mt-2 text-4xl font-black text-purple-500">{stats.messages}</div>
    </GlassPanel>
  );
}