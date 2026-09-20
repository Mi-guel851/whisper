"use client";

/* ==========================================================================
   WHISPER ANONYMOUS — WEB APP
   --------------------------------------------------------------------------
   Self-contained in-page 5-tab experience (Home | Discover | Inbox |
   Whispers | Coins) rendered in the content area below the site's existing
   top navbar. The navbar itself is imported untouched — everything this file
   owns lives under `.wwa`, switches panels with local state (no reloads),
   and draws every icon/avatar with inline SVG + CSS (no external assets).
   ========================================================================== */

import { useCallback, useEffect, useRef, useState } from "react";

type TabId = "home" | "discover" | "inbox" | "whispers" | "coins";
type FeedFilter = "foryou" | "trending" | "new" | "discussed";
type WhisperSegment = "received" | "sent" | "public";

/* Each tab carries its own 18px stroke icon now that the bar sits at the
   bottom of the shell: icon over label, the shape every phone nav uses. */
const TABS: { id: TabId; label: string; icon: string; dot?: boolean }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "discover", label: "Discover", icon: "compass" },
  { id: "inbox", label: "Inbox", icon: "inbox" },
  { id: "whispers", label: "Whispers", icon: "ghost", dot: true },
  { id: "coins", label: "Coins", icon: "coin" },
];

const FEED_FILTERS: { id: FeedFilter; label: string }[] = [
  { id: "foryou", label: "For you" },
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
  { id: "discussed", label: "Discussed" },
];

const SEGMENTS: { id: WhisperSegment; label: string }[] = [
  { id: "received", label: "Received" },
  { id: "sent", label: "Sent" },
  { id: "public", label: "Public" },
];

/* --- Inline stroke icons (1.5–2px, currentColor, no libraries) ------------- */

const ICON_PATHS: Record<string, React.ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.35-4.35" />
    </>
  ),
  home: (
    <>
      <path d="M3 10.2 12 3l9 7.2V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </>
  ),
  ghost: (
    <>
      <path d="M12 3a7 7 0 0 0-7 7v9.6l2.3-1.9 2.2 1.9 2.5-1.9 2.5 1.9 2.2-1.9L19 19.6V10a7 7 0 0 0-7-7Z" />
      <path d="M9.6 10.4h.01" />
      <path d="M14.4 10.4h.01" />
    </>
  ),
  back: <path d="m15 18-6-6 6-6" />,
  friends: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  games: (
    <>
      <path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.59l-.7 7A3 3 0 0 0 5 19a3 3 0 0 0 2.72-1.73L9.5 14h5l1.78 3.27A3 3 0 0 0 19 19a3 3 0 0 0 3-3.59l-.7-7A4 4 0 0 0 17.32 5Z" />
      <path d="M6 12h4" />
      <path d="M8 10v4" />
      <circle cx="15.5" cy="12.5" r="0.6" />
      <circle cx="18" cy="10.5" r="0.6" />
    </>
  ),
  chevron: <path d="m9 18 6-6-6-6" />,
  heart: (
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A4.5 4.5 0 0 0 17.5 4c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A4.5 4.5 0 0 0 4 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  ),
  comment: <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />,
  eye: (
    <>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  coin: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M18.09 10.37A6 6 0 1 1 10.34 18" />
      <path d="M7 6h1v4" />
      <path d="m16.71 13.88.7.71-2.82 2.82" />
    </>
  ),
  shield: (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  send: (
    <>
      <path d="M14.54 21.68a.5.5 0 0 0 .94-.02l6.5-19a.5.5 0 0 0-.64-.64l-19 6.5a.5.5 0 0 0-.02.94l7.93 3.18a2 2 0 0 1 1.11 1.11z" />
      <path d="m21.85 2.15-10.94 10.94" />
    </>
  ),
  copy: (
    <>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </>
  ),
  share: (
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.6 13.5 6.8 4" />
      <path d="m15.4 6.5-6.8 4" />
    </>
  ),
  lock: (
    <>
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>
  ),
  inbox: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  feedback: <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  support: (
    <>
      <path d="M3 14v-3a9 9 0 0 1 18 0v3" />
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Z" />
      <path d="M21 14h-3a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-5Z" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
  file: (
    <>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </>
  ),
};

function WwaIcon({
  name,
  size = 18,
  filled = false,
}: {
  name: string;
  size?: number;
  filled?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

/* --- Sample content -------------------------------------------------------- */

const WALLET_ADDRESS = "WHISPERS – 7YSK – EA2V – DVB1 – QCEP";
const WHISPER_LINK = "whisper.app/u/fonzie";
const COIN_BALANCE = "1,279,935";

type FeedPost = {
  id: string;
  initial: string;
  tone: "orange" | "blue";
  user: string;
  meta: string;
  badge: string | null;
  text: string;
  likes: number;
  liked: boolean;
  comments: string;
  views: string;
};

const FEED_POSTS: FeedPost[] = [
  {
    id: "ember",
    initial: "E",
    tone: "orange",
    user: "EmberShade.5553",
    meta: "Anonymous · 18m",
    badge: null,
    text: "Does anyone else rehearse conversations in their head and then the real one goes nothing like it? Just me? Okay.",
    likes: 18,
    liked: false,
    comments: "4",
    views: "231",
  },
  {
    id: "faded",
    initial: "F",
    tone: "blue",
    user: "FadedRaven.4510",
    meta: "Anonymous · 17h",
    badge: "ADVICE",
    text: "Advice needed: my friend keeps canceling plans at the last minute. Do I say something, or just let the friendship fade?",
    likes: 2,
    liked: true,
    comments: "1",
    views: "96",
  },
];

const INBOX_PREVIEWS = [
  {
    id: "in1",
    time: "12m ago",
    message:
      "You've been on my mind lately — your laugh is my favorite sound in a crowded room.",
  },
  {
    id: "in2",
    time: "3h ago",
    message:
      "I see the way you look out for everyone. Someone should look out for you too.",
  },
];

const RECEIVED_WHISPERS = [
  {
    id: "r1",
    time: "2m ago",
    preview: "I think about the conversation we never finished…",
    hint: "Hint · sent by someone who viewed your link 3 times this week.",
  },
  {
    id: "r2",
    time: "1h ago",
    preview: "Your smile today made my whole week better.",
    hint: "Hint · sent by someone in your recently viewed list.",
  },
  {
    id: "r3",
    time: "Yesterday",
    preview: "I wish I had the courage to say this to your face…",
    hint: "Hint · sent by a mutual friend.",
  },
];

const SENT_WHISPERS = [
  {
    id: "s1",
    to: "EmberShade.5553",
    time: "3h ago",
    text: "Your post about late-night honesty really resonated with me. Never change.",
    status: "Delivered",
  },
  {
    id: "s2",
    to: "FadedRaven.4510",
    time: "2d ago",
    text: "Say something. Real friends prefer honesty over a slow goodbye.",
    status: "Read",
  },
];

const PUBLIC_WHISPERS = [
  {
    id: "p1",
    time: "5h ago",
    text: "Kindness is free, but it spends like a fortune. Be generous with it today.",
    likes: "14",
    comments: "3",
    views: "512",
  },
  {
    id: "p2",
    time: "1d ago",
    text: "Growth looks a lot like outgrowing rooms you once begged to be in.",
    likes: "9",
    comments: "2",
    views: "388",
  },
];

const COIN_PACKS = [
  { id: "c100", amount: "100", price: "₦1,000", popular: false },
  { id: "c300", amount: "300", price: "₦3,000", popular: true },
  { id: "c500", amount: "500", price: "₦5,000", popular: false },
  { id: "c1000", amount: "1,000", price: "₦10,000", popular: false },
];

const WALLET_HISTORY = [
  { id: "h1", kind: "spent" as const, title: "Unlock hint", date: "Sep 17, 2026", delta: "−40" },
  { id: "h2", kind: "earned" as const, title: "Coin purchase", date: "Sep 15, 2026", delta: "+300" },
];

const SUPPORT_LINKS = [
  { label: "Feedback", href: "/feedback", icon: "feedback" },
  { label: "Contact support", href: "/contact-support", icon: "support" },
  { label: "Help center", href: "/help-center", icon: "help" },
  { label: "Community guidelines", href: "/community-guidelines", icon: "shield" },
];

const LEGAL_LINKS = [
  { label: "Privacy policy", href: "/privacy", icon: "lock" },
  { label: "Terms of service", href: "/terms", icon: "file" },
];

/* --- Component ------------------------------------------------------------- */

export default function WhisperWebApp() {
  const [activeTab, setActiveTab] = useState<TabId>("home");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("foryou");
  const [segment, setSegment] = useState<WhisperSegment>("received");
  const [likes, setLikes] = useState<Record<string, { liked: boolean; count: number }>>(() =>
    Object.fromEntries(FEED_POSTS.map((p) => [p.id, { liked: p.liked, count: p.likes }]))
  );
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [unlocked, setUnlocked] = useState<Record<string, boolean>>({});
  const [replying, setReplying] = useState<Record<string, boolean>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [bought, setBought] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  const switchTab = useCallback((id: TabId) => {
    setActiveTab(id);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable — the UI confirmation still applies */
      }
      area.remove();
    }
  }, []);

  const handleCopyAddress = useCallback(async () => {
    await copyText(WALLET_ADDRESS);
    setCopiedAddress(true);
    showToast("Wallet address copied");
    setTimeout(() => setCopiedAddress(false), 1500);
  }, [copyText, showToast]);

  const handleCopyLink = useCallback(async () => {
    await copyText(`https://${WHISPER_LINK}`);
    setCopiedLink(true);
    showToast("Whisper link copied");
    setTimeout(() => setCopiedLink(false), 1500);
  }, [copyText, showToast]);

  const handleShareLink = useCallback(async () => {
    const url = `https://${WHISPER_LINK}`;
    const nav = navigator as Navigator & {
      share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    };
    if (typeof nav.share === "function") {
      try {
        await nav.share({ title: "Whisper", text: "Send me an anonymous whisper", url });
        return;
      } catch {
        /* dismissed — fall through to copy */
      }
    }
    await copyText(url);
    showToast("Link copied — share it anywhere");
  }, [copyText, showToast]);

  const toggleLike = useCallback((id: string) => {
    setLikes((prev) => {
      const current = prev[id] ?? { liked: false, count: 0 };
      const liked = !current.liked;
      return { ...prev, [id]: { liked, count: current.count + (liked ? 1 : -1) } };
    });
  }, []);

  const handleBuy = useCallback(
    (pack: { id: string; amount: string }) => {
      setBought((prev) => ({ ...prev, [pack.id]: true }));
      showToast(`Added! ${pack.amount} Whisper Coins · Charged via Paystack`);
      /* "Added ✓" is a receipt, not a state: it clears itself after 1.2s. */
      setTimeout(() => setBought((prev) => ({ ...prev, [pack.id]: false })), 1200);
    },
    [showToast]
  );

  const sendReply = useCallback(
    (id: string) => {
      setReplying((prev) => ({ ...prev, [id]: false }));
      setReplies((prev) => ({ ...prev, [id]: "" }));
      showToast("Reply sent anonymously");
    },
    [showToast]
  );

  const q = query.trim().toLowerCase();
  const matches = (label: string) => q === "" || label.toLowerCase().includes(q);
  const supportResults = SUPPORT_LINKS.filter((item) => matches(item.label));
  const legalResults = LEGAL_LINKS.filter((item) => matches(item.label));
  const showFriends = matches("friends");
  const showGames = matches("games") || matches("whisper games");
  const searchEmpty = q !== "" && !showFriends && !showGames && supportResults.length === 0 && legalResults.length === 0;

  return (
    <div className="wwa">
      {/* App bar — logo mark + wordmark, then search / notifications / avatar.
          52px, hairline underline, flat app background (no blur). */}
      <header className="wwa-navbar">
        <button
          type="button"
          className="wwa-brand"
          onClick={() => switchTab("home")}
          aria-label="Whisper home"
        >
          <span className="wwa-logo" aria-hidden="true">
            <WwaIcon name="ghost" size={16} />
          </span>
          <span className="wwa-wordmark">Whisper</span>
        </button>

        <div className="wwa-nav-actions">
          <button
            type="button"
            className="wwa-nav-btn"
            aria-label="Search whispers"
            onClick={() => {
              switchTab("discover");
              showToast("Search people, topics and games");
            }}
          >
            <WwaIcon name="search" size={18} />
          </button>
          <button
            type="button"
            className="wwa-nav-btn"
            aria-label="Open whispers"
            onClick={() => switchTab("whispers")}
          >
            <WwaIcon name="bell" size={18} />
            <span className="wwa-nav-dot" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="wwa-nav-avatar"
            aria-label="Open your profile"
            onClick={() => showToast("Opening your profile…")}
          >
            F
          </button>
        </div>
      </header>

      <div className="wwa-scroll" ref={scrollRef}>
        <div className="wwa-container wwa-panels">
          {/* ============================ HOME ============================ */}
          {activeTab === "home" && (
            <section
              key="home"
              id="wwa-panel-home"
              role="tabpanel"
              aria-labelledby="wwa-tab-home"
              className="wwa-panel"
            >
              {/* Hero — deepest surface gradient with two brand glow orbs
                  painted behind the content (pointer-events none, z-index 0;
                  the copy and buttons sit at z-index 1 above them). */}
              <div className="wwa-hero">
                <span className="wwa-hero-orb is-top" aria-hidden="true" />
                <span className="wwa-hero-orb is-bottom" aria-hidden="true" />
                <div className="wwa-hero-inner">
                  <span className="wwa-badge wwa-badge-purple">
                    <WwaIcon name="ghost" size={12} />
                    YOUR SPACE
                  </span>
                  <h1 className="wwa-hero-title">Hey, Fonzie ✦</h1>
                  <p className="wwa-hero-sub">Your inbox is open — let the honest thoughts in.</p>
                  <div className="wwa-hero-actions">
                    <button type="button" className="wwa-btn wwa-btn-primary" onClick={() => switchTab("whispers")}>
                      Open whispers <WwaIcon name="arrow" size={16} />
                    </button>
                    <button type="button" className="wwa-btn wwa-btn-ghost" onClick={handleShareLink}>
                      Share link
                    </button>
                  </div>
                </div>
              </div>

              <div className="wwa-stats">
                <div className="wwa-stat">
                  <span className="wwa-stat-value">30</span>
                  <span className="wwa-stat-name">Whispers</span>
                  <span className="wwa-stat-delta is-green">+5 this week</span>
                </div>
                <div className="wwa-stat">
                  <span className="wwa-stat-value">64</span>
                  <span className="wwa-stat-name">Link views</span>
                  <span className="wwa-stat-delta is-muted">+0 today</span>
                </div>
                <div className="wwa-stat">
                  <span className="wwa-stat-value">145</span>
                  <span className="wwa-stat-name">Post views</span>
                  <span className="wwa-stat-delta is-green">+6 live</span>
                </div>
              </div>

              <div className="wwa-section">
                <span className="wwa-label">Explore</span>
                <div className="wwa-duo">
                  <button
                    type="button"
                    className="wwa-tap-card"
                    onClick={() => showToast("Opening Friends…")}
                  >
                    <span className="wwa-tap-icon is-purple">
                      <WwaIcon name="friends" size={16} />
                    </span>
                    <span>
                      <span className="wwa-tap-title">Friends</span>
                      <span className="wwa-tap-sub">Chat &amp; connect</span>
                    </span>
                    <span className="wwa-tap-chevron">
                      <WwaIcon name="chevron" size={16} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="wwa-tap-card"
                    onClick={() => showToast("Opening Whisper Games…")}
                  >
                    <span className="wwa-tap-icon is-blue">
                      <WwaIcon name="games" size={16} />
                    </span>
                    <span>
                      <span className="wwa-tap-title">Games</span>
                      <span className="wwa-tap-sub">Play &amp; win</span>
                    </span>
                    <span className="wwa-tap-chevron">
                      <WwaIcon name="chevron" size={16} />
                    </span>
                  </button>
                </div>
              </div>

              <div className="wwa-section">
                <div className="wwa-feed-head">
                  <h2 className="wwa-feed-title">Public feed</h2>
                  <button type="button" className="wwa-view-all" onClick={() => switchTab("discover")}>
                    View all <WwaIcon name="arrow" size={14} />
                  </button>
                </div>
                <div className="wwa-feedtabs" role="tablist" aria-label="Feed filters">
                  {FEED_FILTERS.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      role="tab"
                      aria-selected={feedFilter === filter.id}
                      className={feedFilter === filter.id ? "wwa-feedtab is-active" : "wwa-feedtab"}
                      onClick={() => setFeedFilter(filter.id)}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
                {/* keyed on the active filter so the 100ms fade replays on every
                    switch instead of only on first mount */}
                <div className="wwa-feed-list" key={feedFilter}>
                  {FEED_POSTS.map((post) => {
                    const state = likes[post.id] ?? { liked: post.liked, count: post.likes };
                    return (
                      <article key={post.id} className="wwa-card">
                        {post.badge && <span className="wwa-post-flag">{post.badge}</span>}
                        <div className="wwa-post-head">
                          <span className={`wwa-avatar wwa-avatar-${post.tone}`} aria-hidden="true">
                            {post.initial}
                          </span>
                          <div className="wwa-post-who">
                            <span className="wwa-post-user">{post.user}</span>
                            <span className="wwa-post-meta">{post.meta}</span>
                          </div>
                        </div>
                        <p className="wwa-post-body">{post.text}</p>
                        <div className="wwa-post-actions">
                          <button
                            type="button"
                            aria-pressed={state.liked}
                            aria-label={state.liked ? "Unlike this post" : "Like this post"}
                            className={state.liked ? "wwa-action is-liked" : "wwa-action"}
                            onClick={() => toggleLike(post.id)}
                          >
                            <WwaIcon name="heart" size={14} filled={state.liked} />
                            {state.count}
                          </button>
                          <button
                            type="button"
                            className="wwa-action"
                            aria-label="View comments"
                            onClick={() => showToast("Opening comments…")}
                          >
                            <WwaIcon name="comment" size={14} />
                            {post.comments}
                          </button>
                          <span className="wwa-post-views">
                            <WwaIcon name="eye" size={12} /> {post.views}
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>

              <div className="wwa-section">
                <span className="wwa-label">Your Coins</span>
                <div className="wwa-coins-strip">
                  <span className="wwa-coin-icon" aria-hidden="true">
                    <WwaIcon name="coin" size={18} />
                  </span>
                  <span>
                    <span className="wwa-coins-balance">{COIN_BALANCE}</span>
                    <span className="wwa-coins-sub">Whisper Coins</span>
                  </span>
                  <span className="wwa-coins-actions">
                    <button
                      type="button"
                      className="wwa-btn wwa-btn-primary wwa-btn-sm"
                      onClick={() => switchTab("coins")}
                    >
                      Buy more
                    </button>
                    <button
                      type="button"
                      className="wwa-btn wwa-btn-ghost wwa-btn-sm"
                      onClick={() => showToast("Pick a recipient to transfer coins")}
                    >
                      Transfer
                    </button>
                  </span>
                </div>
              </div>

              <div className="wwa-section">
                <button
                  type="button"
                  className="wwa-tap-card wwa-live-card"
                  onClick={() => switchTab("discover")}
                >
                  <span className="wwa-live-icon" aria-hidden="true">
                    <WwaIcon name="eye" size={16} />
                  </span>
                  <span>
                    <span className="wwa-tap-title">Public feed</span>
                    <span className="wwa-tap-sub">Whispers from across the app, live right now.</span>
                  </span>
                  <span className="wwa-live-badge">
                    <span className="wwa-live-dot" aria-hidden="true" />
                    LIVE
                  </span>
                  <span className="wwa-tap-chevron">
                    <WwaIcon name="chevron" size={18} />
                  </span>
                </button>
              </div>
            </section>
          )}

          {/* ========================== DISCOVER ========================== */}
          {activeTab === "discover" && (
            <section
              key="discover"
              id="wwa-panel-discover"
              role="tabpanel"
              aria-labelledby="wwa-tab-discover"
              className="wwa-panel"
            >
              <div className="wwa-page-head">
                <h1 className="wwa-page-title is-italic">
                  Discover <span className="wwa-pill-inline">EXPLORE</span>
                </h1>
                <p className="wwa-page-sub">Your world, expanded.</p>
              </div>

              <div className="wwa-search">
                <WwaIcon name="search" size={14} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search people, topics, games…"
                  aria-label="Search people, topics, games"
                />
              </div>

              {searchEmpty ? (
                <div className="wwa-card wwa-empty">
                  No matches for “{query.trim()}” — try people, topics or games.
                </div>
              ) : (
                <>
                  {(showFriends || showGames) && (
                    <div className="wwa-feature-list">
                      {showFriends && (
                        <button
                          type="button"
                          className="wwa-tap-card wwa-feature-card"
                          onClick={() => showToast("Opening Friends…")}
                        >
                          <span className="wwa-feature-icon is-purple">
                            <WwaIcon name="friends" size={20} />
                          </span>
                          <span className="wwa-feature-body">
                            <span className="wwa-feature-title">Friends</span>
                            <span className="wwa-feature-sub">Connect, chat and discover new people.</span>
                          </span>
                          <span className="wwa-feature-chevron">
                            <WwaIcon name="chevron" size={16} />
                          </span>
                        </button>
                      )}
                      {showGames && (
                        <button
                          type="button"
                          className="wwa-tap-card wwa-feature-card"
                          onClick={() => showToast("Opening Whisper Games…")}
                        >
                          <span className="wwa-feature-icon is-blue">
                            <WwaIcon name="games" size={20} />
                          </span>
                          <span className="wwa-feature-body">
                            <span className="wwa-feature-title">Whisper Games</span>
                            <span className="wwa-feature-sub">Play, have fun and win rewards.</span>
                          </span>
                          <span className="wwa-feature-chevron">
                            <WwaIcon name="chevron" size={16} />
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {supportResults.length > 0 && (
                    <div className="wwa-section">
                      <span className="wwa-label">Support</span>
                      <div className="wwa-mini-grid">
                        {supportResults.map((item) => (
                          <a key={item.label} href={item.href} className="wwa-mini-card">
                            <span className="wwa-mini-icon" aria-hidden="true">
                              <WwaIcon name={item.icon} size={15} />
                            </span>
                            <span className="wwa-mini-label">{item.label}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {q === "" && (
                    <div className="wwa-section">
                      <button
                        type="button"
                        className="wwa-tap-card wwa-live-card"
                        onClick={() => showToast("Opening the live public feed…")}
                      >
                        <span className="wwa-live-icon" aria-hidden="true">
                          <WwaIcon name="eye" size={16} />
                        </span>
                        <span>
                          <span className="wwa-tap-title">Public feed</span>
                          <span className="wwa-tap-sub">Fresh whispers from across the app, right now.</span>
                        </span>
                        <span className="wwa-live-badge">
                          <span className="wwa-live-dot" aria-hidden="true" />
                          LIVE
                        </span>
                        <span className="wwa-tap-chevron">
                          <WwaIcon name="chevron" size={18} />
                        </span>
                      </button>
                    </div>
                  )}

                  {legalResults.length > 0 && (
                    <div className="wwa-section">
                      <span className="wwa-label">Legal</span>
                      <div className="wwa-mini-grid is-legal">
                        {legalResults.map((item) => (
                          <a key={item.label} href={item.href} className="wwa-mini-card">
                            <span className="wwa-mini-icon" aria-hidden="true">
                              <WwaIcon name={item.icon} size={15} />
                            </span>
                            <span className="wwa-mini-label">{item.label}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* ============================ INBOX ============================= */}
          {activeTab === "inbox" && (
            <section
              key="inbox"
              id="wwa-panel-inbox"
              role="tabpanel"
              aria-labelledby="wwa-tab-inbox"
              className="wwa-panel"
            >
              <div className="wwa-page-head">
                <h1 className="wwa-page-title">Inbox</h1>
                <p className="wwa-page-sub">Your anonymous messages</p>
              </div>

              {/* Your whisper link — the sharing surface every new message
                  starts from, so it leads the panel. */}
              <div className="wwa-link-card">
                <span className="wwa-label">Your Whisper Link</span>
                <p className="wwa-link-card-title">A little curiosity starts here.</p>
                <div className="wwa-inset wwa-link-card-box">{WHISPER_LINK}</div>
                <div className="wwa-link-card-actions">
                  <button type="button" className="wwa-btn wwa-btn-ghost" onClick={handleCopyLink}>
                    <WwaIcon name="copy" size={15} />
                    {copiedLink ? "Copied ✓" : "Copy"}
                  </button>
                  <button type="button" className="wwa-btn wwa-btn-primary" onClick={handleShareLink}>
                    <WwaIcon name="share" size={15} />
                    Share
                  </button>
                </div>
              </div>

              {INBOX_PREVIEWS.length === 0 ? (
                <div className="wwa-empty-state">
                  <span className="wwa-empty-icon" aria-hidden="true">
                    <WwaIcon name="ghost" size={40} />
                  </span>
                  <p className="wwa-empty-title">No whispers yet</p>
                  <p className="wwa-empty-sub">Share your link to start receiving messages.</p>
                  <button
                    type="button"
                    className="wwa-btn wwa-btn-primary wwa-empty-cta"
                    onClick={handleShareLink}
                  >
                    <WwaIcon name="share" size={15} />
                    Share my link
                  </button>
                </div>
              ) : (
                <div className="wwa-whisper-list">
                  {INBOX_PREVIEWS.map((item) => {
                    const isOpen = Boolean(revealed[item.id]);
                    return (
                      <div key={item.id} className="wwa-card">
                        <div className="wwa-whisper-preview">
                          <span className="wwa-avatar wwa-avatar-blur" aria-hidden="true" />
                          <span className="wwa-whisper-preview-text">
                            <span className="wwa-whisper-preview-title">Someone sent you a whisper</span>
                            <span className="wwa-whisper-preview-time">{item.time}</span>
                          </span>
                          <button
                            type="button"
                            className="wwa-btn wwa-btn-primary"
                            onClick={() =>
                              setRevealed((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                          >
                            {isOpen ? "Hide" : "Tap to reveal"}
                          </button>
                        </div>
                        {isOpen && <p className="wwa-whisper-revealed">{item.message}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ========================== WHISPERS ========================== */}
          {activeTab === "whispers" && (
            <section
              key="whispers"
              id="wwa-panel-whispers"
              role="tabpanel"
              aria-labelledby="wwa-tab-whispers"
              className="wwa-panel"
            >
              <div className="wwa-page-head">
                <h1 className="wwa-page-title">
                  Whispers <span className="wwa-badge wwa-badge-purple wwa-count-pill">19 activity</span>
                </h1>
              </div>

              <div className="wwa-segmented" role="tablist" aria-label="Whisper kinds">
                {SEGMENTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={segment === item.id}
                    className={segment === item.id ? "wwa-segmented-btn is-active" : "wwa-segmented-btn"}
                    onClick={() => setSegment(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {segment === "received" && (
                <div className="wwa-whisper-list">
                  {RECEIVED_WHISPERS.map((item) => {
                    const isUnlocked = Boolean(unlocked[item.id]);
                    const isReplying = Boolean(replying[item.id]);
                    return (
                      <div key={item.id} className="wwa-card">
                        <div className="wwa-whisper-head">
                          <span className="wwa-whisper-lock">
                            <WwaIcon name="lock" size={14} />
                          </span>
                          <span>
                            <span className="wwa-whisper-title">Anonymous whisper</span>
                          </span>
                          <span className="wwa-whisper-time is-right">{item.time}</span>
                        </div>
                        <p className={isUnlocked ? "wwa-whisper-preview-line" : "wwa-whisper-preview-line wwa-blur"}>
                          {item.preview}
                        </p>
                        {isUnlocked && <p className="wwa-whisper-hint">{item.hint}</p>}
                        <div className="wwa-whisper-actions">
                          <button
                            type="button"
                            className="wwa-btn wwa-btn-ghost wwa-btn-coin"
                            aria-label={isUnlocked ? "Hide the unlocked hint" : "Unlock hint for 40 coins"}
                            onClick={() => {
                              if (!isUnlocked) showToast("Hint unlocked · −40 coins");
                              setUnlocked((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                            }}
                          >
                            <WwaIcon name="coin" size={13} />
                            {isUnlocked ? "Hide hint" : "Unlock hint −40 coins"}
                          </button>
                          <button
                            type="button"
                            className="wwa-btn wwa-btn-primary wwa-btn-reply"
                            onClick={() =>
                              setReplying((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                          >
                            Reply
                          </button>
                        </div>
                        {isReplying && (
                          <div className="wwa-reply-box">
                            <input
                              type="text"
                              value={replies[item.id] ?? ""}
                              onChange={(event) =>
                                setReplies((prev) => ({ ...prev, [item.id]: event.target.value }))
                              }
                              placeholder="Write an anonymous reply…"
                              aria-label="Write an anonymous reply"
                              maxLength={280}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") sendReply(item.id);
                              }}
                            />
                            <button
                              type="button"
                              className="wwa-btn wwa-btn-primary wwa-btn-sm"
                              onClick={() => sendReply(item.id)}
                            >
                              Send
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {segment === "sent" && (
                <div className="wwa-whisper-list">
                  {SENT_WHISPERS.map((item) => (
                    <div key={item.id} className="wwa-card">
                      <div className="wwa-whisper-head">
                        <span className="wwa-whisper-lock">
                          <WwaIcon name="send" size={17} />
                        </span>
                        <span>
                          <span className="wwa-whisper-title">Sent whisper</span>
                          <span className="wwa-whisper-time">{item.time}</span>
                        </span>
                        <span className="wwa-badge wwa-badge-green" style={{ marginLeft: "auto" }}>
                          {item.status}
                        </span>
                      </div>
                      <span className="wwa-sent-to">To {item.to}</span>
                      <p className="wwa-sent-text">{item.text}</p>
                    </div>
                  ))}
                </div>
              )}

              {segment === "public" && (
                <div className="wwa-whisper-list">
                  {PUBLIC_WHISPERS.map((item) => (
                    <div key={item.id} className="wwa-card">
                      <div className="wwa-whisper-head">
                        <span className="wwa-avatar wwa-avatar-purple" aria-hidden="true">
                          F
                        </span>
                        <span>
                          <span className="wwa-whisper-title">Fonzie · Public post</span>
                          <span className="wwa-whisper-time">{item.time}</span>
                        </span>
                      </div>
                      <p className="wwa-sent-text">{item.text}</p>
                      <div className="wwa-post-actions">
                        <span className="wwa-action is-static">
                          <WwaIcon name="heart" size={17} />
                          {item.likes}
                        </span>
                        <span className="wwa-action is-static">
                          <WwaIcon name="comment" size={17} />
                          {item.comments}
                        </span>
                        <span className="wwa-action is-static">
                          <WwaIcon name="eye" size={17} />
                          {item.views}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="wwa-card wwa-activity-card">
                <span className="wwa-label">Activity this week</span>
                <div className="wwa-activity-row">
                  <div className="wwa-activity-stat">
                    <span className="wwa-activity-value">5</span>
                    <span className="wwa-activity-name">received</span>
                  </div>
                  <div className="wwa-activity-stat">
                    <span className="wwa-activity-value">2</span>
                    <span className="wwa-activity-name">sent</span>
                  </div>
                  <div className="wwa-activity-stat">
                    <span className="wwa-activity-value">6</span>
                    <span className="wwa-activity-name">public posts</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* ============================ COINS ============================= */}
          {activeTab === "coins" && (
            <section
              key="coins"
              id="wwa-panel-coins"
              role="tabpanel"
              aria-labelledby="wwa-tab-coins"
              className="wwa-panel"
            >
              <div className="wwa-back-bar">
                <button
                  type="button"
                  className="wwa-back-btn"
                  aria-label="Back"
                  onClick={() => switchTab("home")}
                >
                  <WwaIcon name="back" size={16} />
                </button>
                <h1 className="wwa-wallet-title">Whisper Coins</h1>
              </div>

              {/* Wallet hero — deepest card gradient, purple orb top-right and
                  pink orb bottom-left, both inert and beneath the content. */}
              <div className="wwa-wallet">
                <span className="wwa-wallet-orb is-top" aria-hidden="true" />
                <span className="wwa-wallet-orb is-bottom" aria-hidden="true" />
                <div className="wwa-wallet-inner">
                  <span className="wwa-badge wwa-badge-purple">
                    <WwaIcon name="shield" size={10} />
                    PREMIUM WALLET
                  </span>
                  <span className="wwa-wallet-balance-label">Current balance</span>
                  <span className="wwa-wallet-balance">
                    <span className="wwa-wallet-spark" aria-hidden="true">
                      ✦
                    </span>
                    {COIN_BALANCE}
                  </span>
                  <p className="wwa-wallet-sub">Whisper Coins · hints, image sends, inbox access</p>
                  <div className="wwa-wallet-address">
                    <span className="wwa-label is-micro">Wallet Address</span>
                    <span className="wwa-wallet-address-value">{WALLET_ADDRESS}</span>
                  </div>
                  <div className="wwa-wallet-actions">
                    <button type="button" className="wwa-btn wwa-btn-ghost" onClick={handleCopyAddress}>
                      <WwaIcon name="copy" size={15} />
                      {copiedAddress ? "Copied!" : "Copy address"}
                    </button>
                    <button
                      type="button"
                      className="wwa-btn wwa-btn-primary"
                      onClick={() => showToast("Pick a recipient to transfer coins")}
                    >
                      <WwaIcon name="send" size={15} />
                      Transfer
                    </button>
                  </div>
                </div>
              </div>

              <div className="wwa-section">
                <div className="wwa-history-head">
                  <span className="wwa-label">Buy Coins</span>
                  <span className="wwa-pay-note">via Paystack</span>
                </div>
                <div className="wwa-pack-grid">
                  {COIN_PACKS.map((pack) => (
                    <div key={pack.id} className={pack.popular ? "wwa-pack is-popular" : "wwa-pack"}>
                      {pack.popular && <span className="wwa-pack-flag">POPULAR</span>}
                      <span className="wwa-coin-icon is-sm" aria-hidden="true">
                        <WwaIcon name="coin" size={15} />
                      </span>
                      <span className="wwa-pack-amount">{pack.amount}</span>
                      <span className="wwa-pack-name">Whisper Coins</span>
                      <span className="wwa-pack-price">{pack.price}</span>
                      <button
                        type="button"
                        className="wwa-btn wwa-btn-primary"
                        onClick={() => handleBuy(pack)}
                      >
                        {bought[pack.id] ? "Added ✓" : "Buy now"}
                      </button>
                    </div>
                  ))}
                </div>
                <p className="wwa-pay-note is-note">Charged via Paystack</p>
              </div>

              <div className="wwa-section">
                <div className="wwa-history-head">
                  <span className="wwa-label">Wallet History</span>
                  <span className="wwa-history-count">4 of 20+</span>
                </div>
                <div className="wwa-history-list">
                  {WALLET_HISTORY.map((row) => (
                    <div key={row.id} className="wwa-history-row">
                      <span
                        className={
                          row.kind === "earned"
                            ? "wwa-history-icon is-green"
                            : "wwa-history-icon"
                        }
                      >
                        <WwaIcon name={row.kind === "earned" ? "coin" : "lock"} size={15} />
                      </span>
                      <span className="wwa-history-body">
                        <span className="wwa-history-title">{row.title}</span>
                        <span className="wwa-history-date">{row.date}</span>
                      </span>
                      <span
                        className={
                          row.kind === "earned"
                            ? "wwa-history-delta is-green"
                            : "wwa-history-delta is-red"
                        }
                      >
                        {row.delta}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Bottom navigation — icon over label, 44px tap targets, gradient pill
          under the active tab, and the always-on red dot on Whispers. */}
      <nav className="wwa-tabbar" role="tablist" aria-label="Whisper sections">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`wwa-panel-${tab.id}`}
            id={`wwa-tab-${tab.id}`}
            className={activeTab === tab.id ? "wwa-tab is-active" : "wwa-tab"}
            onClick={() => switchTab(tab.id)}
          >
            <span className="wwa-tab-icon">
              <WwaIcon name={tab.icon} size={18} />
              {tab.dot && <span className="wwa-tab-dot" aria-label="New activity" />}
            </span>
            <span className="wwa-tab-label">{tab.label}</span>
            <span className="wwa-tab-pill" aria-hidden="true" />
          </button>
        ))}
      </nav>

      {toast && (
        <div className="wwa-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
