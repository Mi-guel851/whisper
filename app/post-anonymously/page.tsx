import Link from "next/link";
import type { Metadata } from "next";

import AnswerPage from "@/components/seo/AnswerPage";
import { contentPageGraph, pageMetadata } from "@/lib/seo";

/**
 * The "post anonymously" page.
 *
 * Different intent from the other two: this reader does not want an inbox, they
 * want to say something in public without it being attached to them. So the page
 * answers what anonymous posting covers, what it deliberately does not, and what
 * happens to the post afterwards (it expires).
 */

const FAQS = [
  {
    question: "What does anonymous posting mean on Whisper?",
    answer:
      "A post on the public Whispers feed is published without the author's name, username or profile photo attached. Readers see the post, not the person who wrote it.",
  },
  {
    question: "Can anyone tell it was me?",
    answer:
      "The post itself carries no name or photo, and Whisper does not offer readers a way to reveal the author. Whisper's own moderation can still see which account posted, because abuse has to be actionable.",
  },
  {
    question: "How long does an anonymous post stay up?",
    answer:
      "Public feed posts expire seven days after they are posted. After that the post and its share links stop resolving, so old posts do not accumulate against you.",
  },
  {
    question: "Can I post under my name if I want to?",
    answer:
      "Yes. Anonymous is the default, not a cage: you can choose to attribute a feed post, and you can show your display name on your own public link from Settings. Signed-in readers still see your anonymous handle when they open your link.",
  },
  {
    question: "Can I post anonymously without an account?",
    answer:
      "No. Anonymous means anonymous to readers, not unattributed to the platform: a Whisper account is required to post, which is what makes reporting and moderation possible.",
  },
  {
    question: "Do anonymous posts cost coins?",
    answer:
      "Posting is free. Whisper Coins are optional and are used for extras such as profile personalisation and unlocking a hint on a whisper.",
  },
];

export const metadata: Metadata = pageMetadata({
  title: "How to post anonymously — Whisper",
  description:
    "Post to Whisper's public feed without your name, photo or username attached. What anonymous posting covers, what it does not, and when posts expire.",
  path: "/post-anonymously",
  ogAlt: "How to post anonymously on Whisper",
});

export default function PostAnonymouslyPage() {
  return (
    <AnswerPage
      eyebrow="Anonymous posting"
      title="How to post anonymously"
      lead="On Whisper, a public post is published without your name, your username or your photo. Readers see what you said — not who said it — and the post expires after seven days."
      graph={contentPageGraph({
        path: "/post-anonymously",
        title: "How to post anonymously — Whisper",
        description:
          "Post to Whisper's public feed without your name, photo or username attached. What anonymous posting covers, what it does not, and when posts expire.",
        breadcrumbLabel: "Post anonymously",
        faqs: FAQS.map((faq) => ({ question: faq.question, answer: faq.answer })),
      })}
      sections={[
        {
          heading: "How to post anonymously, step by step",
          body: (
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                <strong className="text-white">Sign in to Whisper.</strong> Posting needs an account —
                that is what makes reporting and moderation possible.
              </li>
              <li>
                <strong className="text-white">Open the public feed.</strong> The Whispers tab is the
                public timeline; nothing there is addressed to a person.
              </li>
              <li>
                <strong className="text-white">Write the post.</strong> Text, or text with an image.
                Keep anonymity off your mind: the composer does not attach your name by default.
              </li>
              <li>
                <strong className="text-white">Publish.</strong> The post appears on the feed under no
                name and no photo, and starts a seven-day clock.
              </li>
            </ol>
          ),
        },
        {
          heading: "What is attached to an anonymous post — and what is not",
          body: (
            <>
              <p>
                <strong className="text-white">Not attached:</strong> your display name, your
                username, your profile photo, your contact details.
              </p>
              <p>
                <strong className="text-white">Attached:</strong> the post itself, its timestamp, and
                the fact that an account posted it — visible to Whisper&apos;s moderation, never to
                readers. That distinction is what lets abuse be removed without exposing everyone
                else.
              </p>
            </>
          ),
        },
        {
          heading: "Posts expire",
          body: (
            <p>
              A public feed post is deleted seven days after it is posted, and its share links stop
              working. One-to-one chats work on a shorter clock: messages are deleted 24 hours after
              they are sent, for both people, by default. Nothing in Whisper keeps a permanent public
              archive of what you said anonymously.
            </p>
          ),
        },
        {
          heading: "Anonymous does not mean unaccountable",
          body: (
            <p>
              The{" "}
              <Link href="/community-guidelines" className="text-purple-300 hover:text-purple-200">
                community guidelines
              </Link>{" "}
              apply to anonymous posts exactly as they apply to named ones. Hate speech, threats,
              sharing someone&apos;s personal information and spam are removed, and accounts that keep
              at it are suspended. Anonymity protects the shy, not the harmful.
            </p>
          ),
        },
        {
          heading: "Posting anonymously vs. receiving anonymously",
          body: (
            <p>
              Posting is the public half of Whisper. The private half is your whisper link: people
              write to you directly and only you read it —{" "}
              <Link href="/receive-anonymous-messages" className="text-purple-300 hover:text-purple-200">
                how to receive anonymous messages
              </Link>
              . Both are anonymous; only one is addressed to you.
            </p>
          ),
        },
      ]}
      faqs={FAQS}
    />
  );
}
