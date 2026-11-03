"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import BottomNavigation from "@/components/BottomNavigation";
import VerificationCenter from "@/components/membership/VerificationCenter";
import { useRouter } from "next/navigation";
import "@/app/premium/membership.css";

export default function VerificationPage() {
  const router = useRouter();
  return <main className="membership-page"><div className="membership-shell" style={{ maxWidth: 820 }}>
    <header className="membership-top"><Link className="membership-brand" href="/coins"><ArrowLeft size={18} /> Whisper Coins</Link><span className="membership-period">Whisper verification</span></header>
    <div style={{ paddingTop: 32 }}><VerificationCenter onMembershipNeeded={() => router.push("/coins#membership-plans")} /></div>
    <BottomNavigation />
  </div></main>;
}
