/**
 * The help centre's questions, in one place.
 *
 * They live here rather than inside the page because they are now used twice:
 * the page renders them for a reader, and `app/help-center/layout.tsx` publishes
 * them as FAQPage structured data so an answer engine can quote them. Two copies
 * of the same answer is exactly how a site ends up contradicting itself.
 */
export type HelpFaq = { q: string; a: string };

export const HELP_FAQS: readonly HelpFaq[] = [
  {
    q: "How do I create my anonymous link?",
    a: "After registering, go to your Profile page and set a username. Your shareable link will be generated automatically in the format whi-sper.me/u/yourusername. Share it anywhere to start receiving anonymous messages.",
  },
  {
    q: "Does sending a whisper reveal who I am?",
    a: "Unlock a hint on the whisper to find out more about who sent it.",
  },
  {
    q: "Who can see my display name?",
    a: "Your display name is never shown in normal chats. Everyone in a chat stays anonymous, and there is no setting to change that. Your real name can only appear where you deliberately publish it: on a public feed post you choose not to post anonymously, or on your own public link if you turn on \"Show my name on my public link\" in Settings. Even then, people who are signed in to the app still see your anonymous name when they open your link. Public profiles, links and attributed posts may show your @username; choose a username that does not identify you if you want to stay pseudonymous.",
  },
  {
    q: "Can I pin a message?",
    a: "Yes, inside a chat. Open the conversation, press and hold the message you want to pin, and choose Pin — you'll be asked how long it should stay pinned. Pinned messages appear in a bar at the top of that chat. Anonymous whispers on the Whispers tab can't be pinned or favorited.",
  },
  {
    q: "Can I attach images to messages?",
    a: "Yes. When sending a message through a Whisper link, you can optionally attach an image. Images are processed and displayed anonymously alongside the message text.",
  },
  {
    q: "Someone is harassing me. What can I do?",
    a: "Open Contact Support and choose Report Abuse. Include as much detail as you can. You can also delete a whisper from the Whispers tab.",
  },
  {
    q: "What are Whisper Coins?",
    a: "Whisper Coins are virtual currency used to unlock premium features and profile enhancements. Visit the Coin Store to purchase coins or check your balance on the dashboard.",
  },
  {
    q: "How do I delete my account?",
    a: "Go to Settings and scroll to the bottom. Logging out signs you out of the current session. For full account deletion, please contact support through the Contact Support page.",
  },
  {
    q: "Is my data secure?",
    a: "Yes. Messages are stored securely on Whisper's servers, and all data in transit is encrypted with TLS. Passwords are hashed and never stored in plain text. See our Privacy Policy for full details on data handling and retention.",
  },
];;
