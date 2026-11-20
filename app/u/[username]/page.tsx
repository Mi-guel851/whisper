import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicWhisperBadge, publicWhisperRecipient } from "@/lib/publicWhisperRecipient";
import ClientPage from "./ClientPage";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Send an anonymous message", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ username: string }> }) {
  const username = (await params).username;
  const recipient = await publicWhisperRecipient(username);
  if (!recipient) notFound();
  // The seal color is public. Profile id, anonymous handle, bio and activity stay off this page.
  const badge = await publicWhisperBadge(recipient.username);
  return <ClientPage username={recipient.username} hasAvatar={Boolean(recipient.avatar_url)} badge={badge} />;
}
