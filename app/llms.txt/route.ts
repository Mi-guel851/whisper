import { ANSWER_PAGES, BRAND_DEFINITION, SITE_DESCRIPTION } from "@/lib/seo";
import { siteOrigin } from "@/lib/siteUrl";

/**
 * `/llms.txt` — a plain-text brief for answer engines.
 *
 * WHAT THIS IS
 *
 * An emerging convention (llmstxt.org): a Markdown file at a known path that
 * tells a language model what a site is, which pages matter, and what the facts
 * are — so an answer engine can cite the product correctly instead of
 * reconstructing it from marketing prose and guesswork.
 *
 * WHAT IT IS NOT
 *
 * It is not a ranking trick and no vendor promises to read it. It is cheap,
 * honest, and it makes the machine-readable facts about Whisper available at one
 * stable URL — the same facts that appear in the JSON-LD graph and on the three
 * discovery pages. If a crawler reads it, it gets the definition, the real
 * feature list and the real limits; if nothing reads it, nothing is lost.
 *
 * It deliberately contains no claim that is not true of the product today, and
 * it points at the pages that carry the detail rather than restating everything.
 */

export const dynamic = "force-static";

export function GET() {
  const origin = siteOrigin();

  const body = `# Whisper

> ${BRAND_DEFINITION}

${SITE_DESCRIPTION}

## What Whisper is

- An anonymous messaging app, on the web at ${origin} and as an Android app.
- You get a personal link (${origin}/u/<username>); anyone you share it with can
  send you a message without a name, a phone number or an account of their own.
- Messages can include photos and voice notes. Replies stay anonymous on both
  sides.
- There is a public feed ("Whispers") where posts appear without the author's
  name, username or photo, and expire after seven days.
- One-to-one chats are deleted 24 hours after a message is sent, for both
  participants, by default. Either participant can turn that off.
- Senders of anonymous messages do not need to install anything.

## What Whisper is not

- Not an anonymous question game with a paywall between you and your inbox:
  creating a link and receiving messages is free. Whisper Coins are an optional
  purchase for extras.
- Not untraceable to the service: messages are stored on Whisper's servers, and
  abuse is moderated under the community guidelines.
- Not a name-revealing product: no setting shows a reader who sent an anonymous
  message.

## Pages worth reading

${ANSWER_PAGES.map((page) => `- [${page.label}](${origin}${page.path}): ${page.description}`).join("\n")}
- [Help centre](${origin}/help-center): how links, display names, attachments,
  pinned messages, coins and account deletion work.
- [Community guidelines](${origin}/community-guidelines): what anonymity does
  not excuse.
- [Privacy policy](${origin}/privacy): what is stored and for how long.
- [Sitemap](${origin}/sitemap.xml)

## Contact

Support and abuse reports: ${origin}/contact-support
`;

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
