"use client";

import { useState } from "react";
import GlassPanel from "@/components/GlassPanel";
import BackButton from "@/components/BackButton";
import { LifeBuoy, ChevronDown, Send, User, Bell, MessageSquare } from "lucide-react";
import { HELP_FAQS } from "@/lib/helpFaqs";

const GUIDES = [
  { icon: Send, title: "Sending Messages", desc: "Attach images and craft anonymous messages through any Whisper link." },
  { icon: User, title: "Setting Up Your Profile", desc: "Customize your username, display name, avatar, and bio." },
  { icon: Bell, title: "Managing Notifications", desc: "Control push notifications and sound alerts in Settings." },
  { icon: MessageSquare, title: "Direct Messages", desc: "Start conversations with other users in your Inbox." },
];

export default function HelpCenterPage() {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  return (
    <main data-safe-snapshot className="relative min-h-screen overflow-hidden theme-bg-gradient text-white px-4 py-16 pb-28">
      <div className="absolute -top-40 -left-40 h-96 w-96 rounded-full bg-purple-600/20 blur-[150px]" />
      <div className="absolute bottom-0 right-0 h-[500px] w-[500px] rounded-full bg-purple-600/20 blur-[180px]" />

      <div className="relative z-10 mx-auto max-w-3xl">
        <BackButton />

        <div className="text-center mb-10">
          <div className="relative inline-block mb-4">
            <div className="absolute inset-0 rounded-3xl bg-purple-500/20 blur-2xl" />
            <div className="relative flex h-16 w-16 items-center justify-center rounded-3xl premium-card border border-white/10 mx-auto">
              <LifeBuoy size={32} className="text-purple-300" />
            </div>
          </div>
          <h1 className="page-title mb-2">Help Center</h1>
          <p className="page-subtitle">Guides and answers to get the most out of Whisper.</p>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-8">
          {GUIDES.map((guide) => {
            const Icon = guide.icon;
            return (
              <GlassPanel key={guide.title} className="rounded-2xl p-4">
                <Icon size={20} className="text-purple-300 mb-2" />
                <h3 className="font-bold text-sm mb-1">{guide.title}</h3>
                <p className="text-xs text-gray-400 leading-snug">{guide.desc}</p>
              </GlassPanel>
            );
          })}
        </div>

        <h2 className="text-xl font-bold mb-4">Frequently Asked Questions</h2>
        <div className="space-y-3">
          {HELP_FAQS.map((faq, idx) => {
            const open = openIdx === idx;
            return (
              <GlassPanel key={faq.q} className="rounded-2xl overflow-hidden">
                <button
                  onClick={() => setOpenIdx(open ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 p-4 text-left"
                >
                  <span className="font-semibold text-sm">{faq.q}</span>
                  <ChevronDown
                    size={18}
                    className={`shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
                  />
                </button>
                {/* The answer is in the DOM whether or not the row is open.
                    Collapsing it out of the document (`{open && …}`) meant the
                    help centre — a page in the sitemap — shipped nine questions
                    with no answers in its HTML, so a crawler or an answer engine
                    had nothing to quote. `sr-only` when closed keeps the UI
                    identical and the text readable by crawlers and screen
                    readers. */}
                <p
                  className={
                    open
                      ? "px-4 pb-4 text-sm text-gray-300 leading-relaxed"
                      : "sr-only"
                  }
                >
                  {faq.a}
                </p>
              </GlassPanel>
            );
          })}
        </div>
      </div>
    </main>
  );
}