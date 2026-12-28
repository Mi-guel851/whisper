"use client";

import { withRequestDeadline } from "@/lib/requestDeadline";
import { loginIdentity } from "@/shared/loginTerms";
import { useRef, useState } from "react";
import Image from "next/image";
import { supabase } from "@/lib/supabase/client";
import { ShieldCheck, HeartHandshake, Ban } from "lucide-react";
import GlassPanel from "./GlassPanel";
import Button from "./Button";

export default function TermsModal({ login, onAccept }: { login: string; onAccept: () => void }) {
  const [loading, setLoading] = useState(false);
  const accepting = useRef(false);
  const [error, setError] = useState("");

  async function handleAccept() {
    if (accepting.current) return;
    accepting.current = true;
    setLoading(true);
    setError("");
    try {
      const { data: { session }, error: sessionError } = await withRequestDeadline(supabase.auth.getSession(), 12_000);
      if (sessionError) throw sessionError;
      if (!session || loginIdentity(session) !== login) throw new Error("Please sign in again to continue.");
      const { error: saveError } = await withRequestDeadline(supabase.from("profiles")
        .update({ terms_accepted: true }).eq("id", session.user.id).select("id").single(), 12_000);
      if (saveError) throw saveError;
      onAccept();
    } catch (error) {
      console.warn("[terms] acceptance could not be synced:", error);
      setError("Couldn't save your agreement. Check your connection and try again.");
    } finally { accepting.current = false; setLoading(false); }
  }

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4">
      <GlassPanel strong className="w-full max-w-md rounded-3xl p-8">
        <div className="flex flex-col items-center text-center">
          <Image src="/brand-mark.png" alt="Whisper" width={44} height={44} />
          <h1 className="page-title mt-4 text-white">
            Before you whisper...
          </h1>
          <p className="mt-2 text-sm text-gray-400">
            Whisper is built on honesty and respect. By continuing, you agree to:
          </p>
        </div>

        <div className="mt-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-400/20">
              <HeartHandshake size={16} className="text-cyan-400" />
            </div>
            <p className="text-sm text-gray-300">
              Be kind. Anonymous doesn&apos;t mean cruel — treat every whisper the way you&apos;d want to be treated.
            </p>
          </div>

          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-purple-500/20">
              <Ban size={16} className="text-purple-400" />
            </div>
            <p className="text-sm text-gray-300">
              No harassment, threats, hate speech, or content meant to harm, expose, or embarrass someone.
            </p>
          </div>

          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-400/20">
              <ShieldCheck size={16} className="text-cyan-400" />
            </div>
            <p className="text-sm text-gray-300">
              Whisper isn&apos;t a place for scandals, rumors, or targeting anyone. It&apos;s for honest, respectful connection.
            </p>
          </div>
        </div>

        {/* Was a hand-rolled gradient with `active:scale-95` — a harder press
            than the rest of the app and no loading state, so the label swapped
            to "Confirming..." and the button changed width mid-submit. */}
        {error && <p role="alert" className="mt-4 text-sm text-red-400">{error}</p>}
        <Button
          className="mt-8"
          size="lg"
          fullWidth
          onClick={handleAccept}
          loading={loading}
        >
          I Agree — Let&apos;s Whisper
        </Button>

        <p className="mt-3 text-center text-xs text-gray-500">
          Violating these guidelines may result in account suspension.
        </p>
      </GlassPanel>
    </div>
  );
}