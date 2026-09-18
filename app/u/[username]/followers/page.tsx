import Link from "next/link";
import { Lock } from "lucide-react";

export default function PrivateFriendsList() {
  return <main className="min-h-dvh px-6 py-20 text-center" style={{ color: "var(--theme-text)" }}><Lock className="mx-auto mb-4" /><h1 className="text-2xl font-bold">Friends lists are private</h1><p className="mt-3 theme-text-muted">Only the account owner can view their friends.</p><Link className="mt-6 inline-block theme-accent-text" href="/friends?tab=friends">View your friends</Link></main>;
}
