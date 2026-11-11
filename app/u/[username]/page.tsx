import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicWhisperRecipient } from "@/lib/publicWhisperRecipient";
import ClientPage from "./ClientPage";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Send an anonymous message", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ username: string }> }) {
  const recipient = await publicWhisperRecipient((await params).username);
  if (!recipient) notFound();
  // Deliberately exclude profile ID, anonymous handle, bio, badges and activity.
  return <ClientPage username={recipient.username} hasAvatar={Boolean(recipient.avatar_url)} />;
}
