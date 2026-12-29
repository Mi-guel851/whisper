import Link from "next/link";
import type { Metadata } from "next";

import AnswerPage from "@/components/seo/AnswerPage";
import { contentPageGraph, pageMetadata } from "@/lib/seo";

/**
 * The "how do I receive anonymous messages" page, with a HowTo body.
 *
 * This is the query with the clearest intent: somebody wants a link that people
 * can write to without revealing themselves. The answer is a procedure, so the
 * page states it as one — five steps, numbered in the copy and encoded as HowTo
 * structured data so an answer engine can return the steps instead of
 * summarising them badly.
 */

const STEPS = [
  {
    name: "Create your Whisper account",
    text: "Sign up with an email address and choose a username. Whisper builds your personal link from that username; nothing else is required.",
  },
  {
    name: "Copy your whisper link",
    text: "Your link looks like whi-sper.me/u/yourname. It is the mailbox: everyone who opens it can write to you, and nobody needs an account to do it.",
  },
  {
    name: "Share it where people can tap it",
    text: "Put it in your Instagram bio, a TikTok caption, a WhatsApp status, a Discord or Telegram group, or your story. The more places it lives, the more messages arrive.",
  },
  {
    name: "Read the messages in your inbox",
    text: "Anonymous messages land in your Whisper inbox in real time — text, photos and voice notes, each from an anonymous handle rather than a person.",
  },
  {
    name: "Reply, react, or delete",
    text: "Answer back without revealing who you are, react to a message, share the good ones, or delete the ones you would rather not keep. You never have to respond.",
  },
] as const;

const FAQS = [
  {
    question: "Where do my anonymous messages appear?",
    answer:
      "In your Whisper inbox. Open the app or the site and every anonymous message sent through your link is listed there, newest first, under an anonymous handle you can reply to.",
  },
  {
    question: "Does someone need an account to send me an anonymous message?",
    answer:
      "No. Opening your link is enough: there is nothing to install and no sign-up step for the sender. They also never see your real identity while writing.",
  },
  {
    question: "Can I share my link without using my real name?",
    answer:
      "Yes. Your username is what your link is built from, so choose one that does not identify you. Nothing on the link page shows your email address or real name.",
  },
  {
    question: "What can people send me?",
    answer:
      "Text, photos and voice notes. Images are processed and displayed anonymously alongside the message, exactly like the text.",
  },
  {
    question: "Can I be harassed through an anonymous link?",
    answer:
      "It can happen on any anonymous inbox, so Whisper gives you block and report controls, server-side moderation and the community guidelines. You can delete a message without replying, and reporting abuse from Contact Support is always available.",
  },
  {
    question: "How many messages can I receive?",
    answer:
      "There is no cap that matters in normal use — a link shared well can receive many messages at once and they all land in the same inbox.",
  },
];

export const metadata: Metadata = pageMetadata({
  title: "How to receive anonymous messages — Whisper",
  description:
    "Create a whisper link, share it in your bio or story, and anonymous messages arrive in your inbox. Senders need no account, and no name is attached to what they send.",
  path: "/receive-anonymous-messages",
  ogAlt: "How to receive anonymous messages on Whisper",
});

export default function ReceiveAnonymousMessagesPage() {
  return (
    <AnswerPage
      eyebrow="Anonymous inbox"
      title="How to receive anonymous messages"
      lead="You need one thing: a link people can write to. On Whisper that link is yours the moment you pick a username, and every message that arrives through it is anonymous — no name, no phone number, no account required to send."
      graph={contentPageGraph({
        path: "/receive-anonymous-messages",
        title: "How to receive anonymous messages — Whisper",
        description:
          "Create a whisper link, share it in your bio or story, and anonymous messages arrive in your inbox. Senders need no account, and no name is attached to what they send.",
        breadcrumbLabel: "Receive anonymous messages",
        faqs: FAQS.map((faq) => ({ question: faq.question, answer: faq.answer })),
        howTo: {
          name: "How to receive anonymous messages on Whisper",
          steps: STEPS.map((step) => ({ name: step.name, text: step.text })),
        },
      })}
      sections={[
        {
          heading: "The five steps",
          id: "how-it-works",
          body: (
            <ol className="list-decimal space-y-3 pl-5">
              {STEPS.map((step, index) => (
                <li key={step.name} id={`step-${index + 1}`}>
                  <strong className="text-white">{step.name}.</strong> {step.text}
                </li>
              ))}
            </ol>
          ),
        },
        {
          heading: "What “anonymous” covers when someone writes to you",
          body: (
            <>
              <p>
                The sender is identified by an anonymous handle, not by a name, a phone number or a
                profile. You can reply to that handle, and the conversation stays anonymous on both
                sides — there is no setting that turns it into a named chat.
              </p>
              <p>
                Whisper itself still stores the message and can act on abuse. Anonymity is about what
                other people can see, not about being invisible to the service.
              </p>
            </>
          ),
        },
        {
          heading: "Where to share the link so messages actually arrive",
          body: (
            <ul className="list-disc space-y-2 pl-5">
              <li>Bio or link field on Instagram, TikTok, X, Threads or Snapchat.</li>
              <li>A story or status where people already talk to you.</li>
              <li>A pinned message in a group chat you are part of.</li>
              <li>Anywhere a stranger is likely to have an opinion but not a way to say it.</li>
            </ul>
          ),
        },
        {
          heading: "Keeping an anonymous inbox civil",
          body: (
            <p>
              You decide what stays. Delete anything you do not want, block a handle that keeps
              pushing, and report what crosses the line in the{" "}
              <Link href="/community-guidelines" className="text-purple-300 hover:text-purple-200">
                community guidelines
              </Link>
              . If someone is harassing you, Contact Support with as much detail as you have — you
              never owe an anonymous sender a reply.
            </p>
          ),
        },
        {
          heading: "If nothing is arriving",
          body: (
            <p>
              Check the link you shared matches your current username exactly (usernames are part of
              the link, so changing one changes the link). If the page loads but messages do not
              appear, pull to refresh the inbox — a sent message is stored first and delivered to the
              inbox immediately after.
            </p>
          ),
        },
      ]}
      faqs={FAQS}
    />
  );
}
