import Link from "next/link";
import type { Metadata } from "next";

import AnswerPage from "@/components/seo/AnswerPage";
import { contentPageGraph, pageMetadata } from "@/lib/seo";

/**
 * The pillar page for "anonymous messaging app".
 *
 * It exists because the homepage is a slogan and the help centre is app
 * instructions: neither page ever says, in the words people search, what kind of
 * product Whisper is. This is the page an answer engine can quote, and it is
 * linked from the footer and from the other two discovery pages.
 */

const FAQS = [
  {
    question: "Is Whisper free to use?",
    answer:
      "Yes. Creating an account, getting your whisper link and receiving anonymous messages are free. Whisper Coins are an optional in-app purchase for premium extras; they are never required to send or read a message.",
  },
  {
    question: "Do I need to install an app to receive anonymous messages?",
    answer:
      "No. Your whisper link works in any browser, and anyone you share it with can open it and write to you without installing anything. There is also a Whisper app for Android if you would rather get push notifications.",
  },
  {
    question: "Can the person I message see my name?",
    answer:
      "No. Whisper does not show names inside a chat. Everyone in a conversation stays anonymous, and there is no setting that turns that off. A name can only appear where you deliberately publish one — on a public feed post you choose to attribute, or on your own public link if you enable that option in Settings.",
  },
  {
    question: "Can I find out who sent an anonymous message?",
    answer:
      "Whisper does not reveal the sender's identity. On a whisper you can unlock a hint for extra context about who might have sent it, but a hint is context, not an identity, and Whisper will not hand one out.",
  },
  {
    question: "Do the people sending me messages need an account?",
    answer:
      "They do not need to install anything, and they never see your real identity either — that is the point of a whisper link. Messages arrive attributed to an anonymous handle you can reply to, not to a person.",
  },
  {
    question: "Do messages disappear?",
    answer:
      "One-to-one chats are deleted 24 hours after a message is sent, for both people, by default; either participant can turn that off. Public feed posts expire after seven days. Anonymous whispers stay in your inbox until you delete them or remove your account.",
  },
  {
    question: "Is Whisper safe to use?",
    answer:
      "Anonymity is not a free pass. Whisper has community guidelines, block and report tools, and server-side moderation, and abuse can be removed and accounts suspended. Read the community guidelines before you share your link widely.",
  },
];

export const metadata: Metadata = pageMetadata({
  title: "Whisper — the anonymous messaging app",
  description:
    "What an anonymous messaging app is and how Whisper works: a personal whisper link, anonymous messages from anyone, anonymous posts, and chats with no names or phone numbers.",
  path: "/anonymous-messaging-app",
  ogAlt: "Whisper — the anonymous messaging app",
});

export default function AnonymousMessagingAppPage() {
  return (
    <AnswerPage
      eyebrow="Anonymous messaging, explained"
      title="Whisper is an anonymous messaging app"
      lead="You get one link. Anyone you share it with can write to you without a name, a phone number, or an account — and you can reply without ever showing who you are."
      graph={contentPageGraph({
        path: "/anonymous-messaging-app",
        title: "Whisper — the anonymous messaging app",
        description:
          "What an anonymous messaging app is and how Whisper works: a personal whisper link, anonymous messages from anyone, anonymous posts, and chats with no names or phone numbers.",
        breadcrumbLabel: "Anonymous messaging app",
        faqs: FAQS.map((faq) => ({ question: faq.question, answer: faq.answer })),
      })}
      sections={[
        {
          heading: "What makes a messaging app anonymous",
          body: (
            <>
              <p>
                An anonymous messaging app is one where what you send is not attached to who you are.
                Three things have to be true for that to mean anything:
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong className="text-white">The address is not an identity.</strong> Whisper
                  conversations are addressed by a link, not by a phone number or a contact card.
                </li>
                <li>
                  <strong className="text-white">Nothing in the message names you.</strong> No display
                  name, no profile photo, no “seen by” trail. Everyone in a chat stays anonymous.
                </li>
                <li>
                  <strong className="text-white">The service says so plainly.</strong> Anonymity that
                  depends on a setting someone else controls is not anonymity. Whisper has no setting
                  that reveals who sent a whisper.
                </li>
              </ul>
              <p>
                What anonymity does <em>not</em> mean: that messages are untraceable to Whisper, or
                that anything goes. Messages are stored on Whisper&apos;s servers, abuse is moderated,
                and the community guidelines apply to everyone.
              </p>
            </>
          ),
        },
        {
          heading: "How Whisper works, in four steps",
          id: "how-it-works",
          body: (
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                <strong className="text-white">Sign up and pick a username.</strong> Your link is
                created for you as <code className="rounded bg-white/10 px-1">whi-sper.me/u/yourname</code>.
              </li>
              <li>
                <strong className="text-white">Share the link.</strong> Instagram bio, TikTok, a
                status update, a group chat — wherever people can tap it.
              </li>
              <li>
                <strong className="text-white">Read what lands.</strong> Anonymous messages, photos
                and voice notes arrive in your inbox in real time.
              </li>
              <li>
                <strong className="text-white">Reply, react, or post.</strong> Answer back without
                revealing who you are, or share the best ones to the public Whispers feed.
              </li>
            </ol>
          ),
        },
        {
          heading: "Two ways to be anonymous here",
          body: (
            <>
              <p>
                <strong className="text-white">Receive anonymously.</strong> Your link is a mailbox
                with no return address.{" "}
                <Link href="/receive-anonymous-messages" className="text-purple-300 hover:text-purple-200">
                  How to receive anonymous messages
                </Link>
                .
              </p>
              <p>
                <strong className="text-white">Post anonymously.</strong> The public Whispers feed
                shows posts without the author&apos;s name or photo attached, and each post expires
                after seven days.{" "}
                <Link href="/post-anonymously" className="text-purple-300 hover:text-purple-200">
                  How to post anonymously
                </Link>
                .
              </p>
              <p>
                One-to-one chats are anonymous too: the person on the other side talks to an anonymous
                handle, not to your profile.
              </p>
            </>
          ),
        },
        {
          heading: "Chats that clear themselves",
          body: (
            <p>
              A conversation is deleted 24 hours after a message is sent, for both people, by default.
              Either participant can turn that off for a conversation, in which case it is kept. The
              expiry is enforced by the server, not by a timer in the app, so closing the app does not
              keep a message alive.
            </p>
          ),
        },
        {
          heading: "Anonymous, not lawless",
          body: (
            <p>
              Anonymity exists to make honesty easier, not to shield harm. Whisper has{" "}
              <Link href="/community-guidelines" className="text-purple-300 hover:text-purple-200">
                community guidelines
              </Link>
              , block and report controls, and moderation that can remove content and suspend
              accounts. If someone is harassing you, report it from Contact Support and delete the
              whisper — you never have to answer.
            </p>
          ),
        },
        {
          heading: "What it costs",
          body: (
            <p>
              Free to start: an account, a link and anonymous messages cost nothing. Whisper Coins are
              an optional in-app purchase for extras such as unlocking a hint on a whisper or
              personalising your profile — never a requirement to read or send a message.
            </p>
          ),
        },
      ]}
      faqs={FAQS}
    />
  );
}
