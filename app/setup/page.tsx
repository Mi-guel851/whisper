"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import AuthShell, { AuthBrand } from "@/components/auth/AuthShell";
import AuthField from "@/components/auth/AuthField";
import { AtSign, Loader2, ArrowRight } from "lucide-react";
import UsernameAvailability from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";

export default function SetupPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [username, setUsername] = useState("");
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(false);
  const availability = useUsernameAvailability(username);

  useEffect(() => {
    async function loadUser() {
      const session = await getCachedSession();

      if (!session) {
        router.push("/login");
        return;
      }

      setUserId(session.user.id);

      const { data } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", session.user.id)
        .single();

      if (data?.username) {
        router.push("/dashboard");
      }
    }

    loadUser();
  }, [router]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();

    const cleanUsername = username.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,24}$/.test(cleanUsername)) {
      showToast("Username must be 3-24 characters: letters, numbers, underscores and dots only.");
      return;
    }

    setLoading(true);

    const { error } = await supabase.from("profiles").upsert({
      id: userId,
      username: cleanUsername,
    });

    setLoading(false);

    if (error) {
      showToast(error.code === "23505" || /duplicate|unique/i.test(error.message)
        ? "That username is already taken."
        : safeErrorMessage(error));
      return;
    }

    router.push("/dashboard");
  }

  return (
    <AuthShell>
      <AuthBrand />

      <h1 className="auth-title">Choose Username</h1>
      <p className="auth-subtitle">This becomes your Whisper profile link.</p>

      <form onSubmit={saveProfile} className="mt-7 space-y-4">
        <AuthField
          label="Username"
          icon={AtSign}
          value={username}
          onChange={(value) => setUsername(value.replace(/[^a-zA-Z0-9_.]/g, "").slice(0, 24).toLowerCase())}
          placeholder="yourname"
          autoComplete="username"
          required
        />
        {username && (
          <p className="auth-link-preview">
            <span>Your link: </span>whi-sper.me/@{username}
          </p>
        )}
        <UsernameAvailability availability={availability} onPick={setUsername} />

        <button type="submit" disabled={loading || usernameBlocksSubmit(availability)} className="auth-submit">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Saving...
            </span>
          ) : (
            <>
              Continue
              <ArrowRight size={18} aria-hidden />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
}
