"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft, Ban, Check, ChevronRight, Flag, LockKeyhole, Palette, Phone, Pin,
  Search, ShieldCheck, UserRound,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, onSessionChange, peekSession } from "@/lib/supabase/session";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useAnonNames } from "@/lib/anonNames";
import { setChatNameVisibility, setGlobalNameReveal, useChatIdentities, type ChatNameVisibility } from "@/lib/chatNames";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import { presenceManager } from "@/lib/realtime/presence";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { useToast } from "@/components/ToastProvider";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import { blockUser, unblockUser } from "@/lib/blocks";
import { submitUserReport, USER_REPORT_REASONS, type UserReportReason } from "@/lib/userReports";
import { peekChatProfilePreview, queueChatProfileIntent, takeChatProfileEntry, type ChatProfileIntent } from "@/lib/chatProfileIntent";
import {
  applyBubbleStyle, bubbleStyleFailureMessage, BUBBLE_STYLES, BUBBLE_STYLE_PRICE, useBubbleStyle,
  type BubbleStyleKey,
} from "@/lib/bubbleStyle";

/** The counterpart is the chat's real anonymous identity, not an invented
 * display name or a public-profile name that would de-anonymise the thread. */
export default function ChatProfilePage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const router = useRouter();
  const { showToast } = useToast();
  // Membership is scoped to both the route and current session, so a reused
  // page cannot paint the previous account's peer before its effect runs.
  const [member, setMember] = useState<{ conversationId: string; userId: string; peerId: string } | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ conversationId: string; userId: string; message: string } | null>(null);
  const [online, setOnline] = useState(false);
  const [friend, setFriend] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState<boolean | null>(null);
  const [blockedEither, setBlockedEither] = useState<boolean | null>(null);
  const [pinCount, setPinCount] = useState(0);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const blockLock = useRef(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<UserReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const reportLock = useRef(false);
  const [toBuy, setToBuy] = useState<BubbleStyleKey | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const styleLock = useRef(false);

  const viewerId = peekSession()?.user.id ?? null;
  const loadError = failure?.conversationId === conversationId && failure.userId === viewerId ? failure.message : null;
  const confirmed = member?.conversationId === conversationId && member.userId === viewerId ? member : null;
  const me = confirmed?.userId ?? null;
  const peerId = confirmed?.peerId ?? null;
  // Public id only. The handoff never contains a revealed name, and cannot
  // enable a tool or read a private field before RLS confirms membership.
  const previewPeerId = viewerId ? peekChatProfilePreview(conversationId, viewerId) : null;
  const displayPeerId = loadError ? null : peerId ?? previewPeerId;
  // A reused route may still hold the previous chat's `loading === false` for
  // one render. Never show its tools until THIS conversation is confirmed.
  const detailsPending = loading || !peerId;
  const nameOf = useAnonNames([displayPeerId]);
  const verifiedOf = useVerifiedUsers([displayPeerId]);
  const { rows: authorizedNames, refresh: refreshNames } = useChatIdentities([conversationId], me);
  const identity = authorizedNames[conversationId];
  const name = identity?.peer_display_name ?? (displayPeerId ? nameOf(displayPeerId) : "Chat participant");
  const [nameBusy, setNameBusy] = useState(false);
  const changeVisibility = async (visibility: ChatNameVisibility) => {
    if (!me || nameBusy) return;
    setNameBusy(true);
    try {
      await setChatNameVisibility(conversationId, visibility);
      await refreshNames();
      showToast("Chat name preference saved", { variant: "success" });
    } catch (error) { showToast(safeErrorMessage(error), { variant: "error" }); }
    finally { setNameBusy(false); }
  };
  const changeGlobal = async () => {
    if (!me || !identity || nameBusy) return;
    setNameBusy(true);
    try {
      await setGlobalNameReveal(!identity.my_global_reveal);
      await refreshNames();
      showToast("Default name preference saved", { variant: "success" });
    } catch (error) { showToast(safeErrorMessage(error), { variant: "error" }); }
    finally { setNameBusy(false); }
  };
  const verified = peerId ? verifiedOf(peerId) : false;
  const { state: bubbleState, error: bubbleError, refresh: refreshStyles, confirmApplied } = useBubbleStyle(me);
  const thread = `/chat/${encodeURIComponent(conversationId)}`;

  const load = useCallback(async (isActive: () => boolean) => {
    setLoading(true);
    setFailure(null);
    setMember(null);
    setBlockedByMe(null);
    setBlockedEither(null);
    setFriend(false);
    setPinCount(0);
    try {
      const session = await getCachedSession();
      if (!isActive()) return;
      if (!session) { router.replace("/login"); return; }
      // Never trust a peer id from navigation. Read and check membership first;
      // the conversation RLS is the other half of this guard.
      const { data: conversation, error } = await supabase.from("conversations")
        .select("user_a,user_b").eq("id", conversationId).maybeSingle();
      if (!isActive()) return;
      if (error || !conversation || (conversation.user_a !== session.user.id && conversation.user_b !== session.user.id)) {
        setFailure({ conversationId, userId: session.user.id,
          message: error ? "Couldn't open this chat profile. Please retry." : "This conversation isn't available to you." });
        return;
      }
      const other = conversation.user_a === session.user.id ? conversation.user_b : conversation.user_a;
      // Paint confirmed participant and start the authorized name read now;
      // friendship, blocks and pins are independent secondary details.
      setMember({ conversationId, userId: session.user.id, peerId: other });
      const [profile, friends, blocks, pins] = await Promise.all([
        supabase.from("profiles").select("username").eq("id", other).maybeSingle(),
        supabase.from("friends").select("id").eq("user_id", session.user.id).eq("friend_id", other).maybeSingle(),
        supabase.from("blocked_users").select("user_id,blocked_user_id").or(
          `and(user_id.eq.${session.user.id},blocked_user_id.eq.${other}),and(user_id.eq.${other},blocked_user_id.eq.${session.user.id})`
        ),
        supabase.from("pinned_messages").select("message_id").eq("conversation_id", conversationId),
      ]);
      if (!isActive()) return;
      setUsername(profile.error ? null : profile.data?.username ?? null);
      setFriend(!friends.error && Boolean(friends.data));
      setPinCount(pins.error ? 0 : (pins.data?.length ?? 0));
      setBlockedByMe(blocks.error ? null : Boolean(blocks.data?.some((row) => row.user_id === session.user.id)));
      setBlockedEither(blocks.error ? null : Boolean(blocks.data?.length));
    } catch {
      if (isActive()) setFailure({ conversationId, userId: peekSession()?.user.id ?? "",
        message: "Couldn't open this chat profile. Please retry." });
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [conversationId, router]);

  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) void load(() => active); });
    return () => { active = false; };
  }, [load, retry]);

  useEffect(() => {
    let owner = peekSession()?.user.id ?? null;
    return onSessionChange((session) => {
      const nextOwner = session?.user.id ?? null;
      if (owner === nextOwner) return; // token refresh is not a new viewer
      owner = nextOwner;
      setMember(null);
      setRetry((value) => value + 1); // re-check the new account's membership
    });
  }, []);

  useEffect(() => {
    if (!me || !peerId) return;
    // Only claim Online if this peer appears in the real presence roster.
    const unsubscribe = presenceManager.subscribe((users) => setOnline(users.some((u) => u.id === peerId)));
    void presenceManager.connect(me);
    return unsubscribe;
  }, [me, peerId]);

  const goToThread = (tool?: ChatProfileIntent) => {
    if (tool && !me) return; // an optimistic preview may only go back
    if (tool && me) queueChatProfileIntent(conversationId, me, tool);
    // Returning from an ordinary push should POP the profile, not add a second
    // chat entry to browser history. A direct-linked profile has no such entry.
    if (!tool && viewerId && takeChatProfileEntry(conversationId, viewerId)) router.back();
    else if (me && takeChatProfileEntry(conversationId, me)) router.back();
    else router.replace(thread);
  };

  const applyStyle = async (style: BubbleStyleKey) => {
    if (!me || !bubbleState || bubbleError || styleLock.current || style === bubbleState.current) return false;
    styleLock.current = true;
    setStyleBusy(true);
    try {
      const result = await applyBubbleStyle(style); // the existing price-checked RPC
      if (result.status !== "applied") { showToast(bubbleStyleFailureMessage(result), { variant: "error" }); return false; }
      confirmApplied(style);
      try { await refreshStyles(); }
      catch { showToast("Style applied, but it couldn't refresh. Reopen this page to see it."); return true; }
      showToast(result.charged > 0 ? `${styleName(style)} added for ${result.charged} coins.` : "Chat style updated.", { variant: "success" });
      return true;
    } catch {
      showToast("Could not update your chat style. Please try again.", { variant: "error" });
      return false;
    } finally {
      styleLock.current = false;
      setStyleBusy(false);
    }
  };

  const selectStyle = (style: BubbleStyleKey) => {
    if (!bubbleState || bubbleError || styleLock.current || style === bubbleState.current) return;
    if (!bubbleState.owned.has(style)) { setToBuy(style); return; }
    setToBuy(null);
    void applyStyle(style);
  };

  const buyStyle = async () => {
    if (!toBuy || styleLock.current) return;
    if (await applyStyle(toBuy)) setToBuy(null); // only a server-confirmed purchase closes it
  };

  const changeBlock = async () => {
    if (!peerId || blockedByMe === null || blockLock.current) return;
    blockLock.current = true;
    setBlockBusy(true);
    try {
      const result = blockedByMe ? await unblockUser(peerId) : await blockUser(peerId);
      if (!result.ok) { showToast(safeErrorMessage(result.error), { variant: "error" }); return; }
      const next = !blockedByMe;
      setBlockedByMe(next);
      // A block placed by the other participant stays unnamed. Re-read both
      // directions after unblocking rather than assuming the pair is unblocked.
      if (next) setBlockedEither(true);
      else {
        const { data, error } = await supabase.from("blocked_users").select("user_id")
          .or(`and(user_id.eq.${me},blocked_user_id.eq.${peerId}),and(user_id.eq.${peerId},blocked_user_id.eq.${me})`);
        setBlockedEither(error ? null : Boolean(data?.length));
      }
      setConfirmBlock(false);
      showToast(next ? "Blocked. Messages and calls are paused; your friendship waits." : result.friendshipRestored ? "Unblocked — you're friends again." : "Unblocked.", { variant: "success" });
    } catch { showToast("Couldn't update the block. Please try again.", { variant: "error" }); }
    finally { blockLock.current = false; setBlockBusy(false); }
  };

  const sendReport = async () => {
    if (!me || !peerId || !reason || reportLock.current) return;
    reportLock.current = true;
    setReportBusy(true);
    try {
      const result = await submitUserReport(me, peerId, reason, details);
      if (!result.ok) { showToast(safeErrorMessage(result.error, "Couldn't send that report. Please try again."), { variant: "error" }); return; }
      showToast(result.alreadyReported ? "You already reported this user." : "Report submitted. A moderator will review it.", { variant: result.alreadyReported ? "subtle" : "success" });
      setReportOpen(false);
      setReason(null);
      setDetails("");
    } finally { reportLock.current = false; setReportBusy(false); }
  };

  return (
    <main className="chat-profile-page" aria-label="Chat profile">
      <div className="chat-profile-frame">
        <header className="chat-profile-header">
          <button type="button" onClick={() => goToThread()} aria-label="Back to conversation" className="chat-profile-back"><ArrowLeft size={21} /></button>
          <h1>Chat profile</h1><span aria-hidden="true" />
        </header>
        {loadError || (!loading && !displayPeerId) ? (
          <div className="chat-profile-state" role="alert">
            <p>{loadError ?? "This conversation isn't available to you."}</p>
            <button type="button" onClick={() => setRetry((value) => value + 1)}>Try again</button>
          </div>
        ) : !displayPeerId ? <div className="chat-profile-state" role="status">Opening chat profile…</div> : (
          <div className="chat-profile-content">
            <section className="chat-profile-person" aria-label="Chat participant">
              <div className="chat-profile-avatar">
                {/* The preview has only the public peer id, never a private name. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={generatedAvatarUrl(displayPeerId)} alt="" width={88} height={88} />
              </div>
              <div className="chat-profile-name"><h2>{name}</h2>{verified && <VerifiedBadge size="compact" />}</div>
              <p className="chat-profile-presence"><span className={!detailsPending && online ? "is-online" : ""} />{detailsPending ? "Loading chat details…" : online ? "Online now" : "Not showing online"}</p>
              <div className="chat-profile-quick" role="group" aria-label="Chat actions">
                <button type="button" onClick={() => goToThread()} aria-label="Return to messages"><span><ArrowLeft size={18} /></span>Message</button>
                {!detailsPending && friend && blockedEither === false && <button type="button" onClick={() => goToThread("call")} aria-label="Start a voice call"><span><Phone size={18} /></span>Voice call</button>}
              </div>
            </section>
            {detailsPending ? <div className="chat-profile-state" role="status">Loading chat settings…</div> : <>
            <section className="chat-profile-section" aria-label="Conversation tools">
              <h3 className="chat-profile-eyebrow">CONVERSATION</h3>
              <div className="chat-profile-tool-list">
                {username && <Tool icon={<UserRound size={18} />} label="View public profile" description="Open their Whisper page" onClick={() => router.push(`/u/${encodeURIComponent(username)}`)} />}
                <Tool icon={<Search size={18} />} label="Search messages" description="Find something in this chat" onClick={() => goToThread("search")} />
                {pinCount > 0 && <Tool icon={<Pin size={18} />} label={`Pinned messages (${pinCount})`} description="Jump to a pinned message" onClick={() => goToThread("pin")} />}
                {friend && blockedEither === false && <Tool icon={<Phone size={18} />} label="Voice call" description="Call within this conversation" onClick={() => goToThread("call")} />}
                <Tool icon={<LockKeyhole size={18} />} label="Chat privacy" description="How this conversation is protected" onClick={() => goToThread("privacy")} />
              </div>
            </section>

            <section className="chat-profile-section" aria-label="Reveal my name">
              <div className="chat-profile-section-title"><UserRound size={18} /><h3>Reveal My Name</h3></div>
              <p className="chat-profile-intro">Normal chats only. Your real display name is private by default. This never identifies the sender of an anonymous Whisper.</p>
              <div className="chat-profile-tool-list">
                <Tool icon={identity?.my_global_reveal ? <Check size={18} /> : <ShieldCheck size={18} />}
                  label={`Default for all chats: ${identity?.my_global_reveal ? "Reveal" : "Anonymous"}`}
                  description="Affects chats without an override" disabled={!identity || nameBusy}
                  onClick={() => void changeGlobal()} />
              </div>
              <div className="chat-profile-styles" role="group" aria-label="This chat name visibility">
                {(["inherit", "reveal", "hide"] as const).map((choice) => (
                  <button type="button" key={choice} className={`chat-profile-style-row${identity?.my_visibility === choice ? " is-selected" : ""}`}
                    onClick={() => void changeVisibility(choice)} disabled={!identity || nameBusy}
                    aria-pressed={identity?.my_visibility === choice}>
                    <span className="chat-profile-style-copy"><strong>{choice === "inherit" ? "Use default" : choice === "reveal" ? "Reveal to this chat" : "Hide in this chat"}</strong>
                      <small>{choice === "hide" ? "Always anonymous here, even if your default is Reveal" : choice === "reveal" ? "Show only your display name to this chat participant" : "Follow your global preference"}</small></span>
                    {identity?.my_visibility === choice ? <span className="chat-profile-style-meta"><Check size={14} /> Selected</span> : null}
                  </button>
                ))}
              </div>
              {!identity && <p className="chat-profile-intro" role="status">Name preferences unavailable — still anonymous. Reopen to retry.</p>}
            </section>

            <section className="chat-profile-section chat-profile-style-section" aria-labelledby="style-heading">
              <div className="chat-profile-section-title"><Palette size={18} /><h3 id="style-heading">Chat bubble style</h3></div>
              <p className="chat-profile-intro">Choose the look of messages you send. Purchased styles follow your account across devices.</p>
              {bubbleError && <div className="chat-profile-style-error" role="alert">{bubbleError} <button type="button" onClick={() => void refreshStyles().catch(() => {})}>Retry</button></div>}
              <div className="chat-profile-styles" role="group" aria-label="Chat bubble style">
                {BUBBLE_STYLES.map((style) => {
                  const selected = bubbleState?.current === style.key;
                  const owned = style.key === "aurora" || bubbleState?.owned.has(style.key);
                  const bubbleColors = { "--profile-bubble-dark": style.dark.bg, "--profile-bubble-light": style.light.bg, "--profile-bubble-border-dark": style.dark.border, "--profile-bubble-border-light": style.light.border } as CSSProperties;
                  return (
                    <button key={style.key} type="button" className={`chat-profile-style-row${selected ? " is-selected" : ""}`}
                      disabled={!bubbleState || Boolean(bubbleError) || styleBusy || selected}
                      onClick={() => selectStyle(style.key)} aria-pressed={selected}
                      aria-label={`${style.label}. ${style.blurb} ${selected ? "Selected" : owned ? "Owned" : `${BUBBLE_STYLE_PRICE} coins`}`}>
                      <span className="chat-profile-mini-bubble" style={bubbleColors} aria-hidden="true">Aa</span>
                      <span className="chat-profile-style-copy"><strong>{style.label}</strong><small>{style.blurb}</small></span>
                      <span className="chat-profile-style-meta">{selected ? <><Check size={14} /> Selected</> : owned ? "Owned" : `${BUBBLE_STYLE_PRICE} coins`}</span>
                    </button>
                  );
                })}
              </div>
              {toBuy && !bubbleState?.owned.has(toBuy) && <div id="chat-style-confirm" className="chat-profile-confirm" role="group" aria-label="Confirm bubble style purchase">
                <p>Buy {styleName(toBuy)} for {BUBBLE_STYLE_PRICE} coins? One purchase, yours across devices.</p>
                <div><button type="button" disabled={styleBusy} onClick={() => setToBuy(null)}>Cancel</button><button type="button" disabled={styleBusy} onClick={() => void buyStyle()}>{styleBusy ? "Applying…" : `Buy · ${BUBBLE_STYLE_PRICE} coins`}</button></div>
              </div>}
            </section>

            <section className="chat-profile-section chat-profile-safety" aria-label="Safety actions">
              <h3 className="chat-profile-eyebrow">SAFETY</h3>
              <Tool icon={<Flag size={18} />} label="Report user" description="Send a report to moderators" danger onClick={() => { setConfirmBlock(false); setReportOpen((was) => !was); }} />
              {reportOpen && <div className="chat-profile-report">
                <p>Reports are anonymous. Choose why you&apos;re reporting this account.</p>
                <div role="radiogroup" aria-label="Report reason" className="chat-profile-reasons">
                  {USER_REPORT_REASONS.map((entry) => <button key={entry.key} type="button" role="radio" aria-checked={reason === entry.key} onClick={() => setReason(entry.key)} className={reason === entry.key ? "is-selected" : ""}>{entry.label}</button>)}
                </div>
                <label className="chat-profile-details">{reason === "other" ? "What happened? (optional)" : "Anything else? (optional)"}<textarea {...PROSE_INPUT_PROPS} value={details} onChange={(e) => setDetails(e.target.value.slice(0, 400))} maxLength={400} rows={2} placeholder="Add context for moderators" /></label>
                <div className="chat-profile-confirm-actions"><button type="button" onClick={() => setReportOpen(false)} disabled={reportBusy}>Cancel</button><button type="button" disabled={!reason || reportBusy} onClick={() => void sendReport()}>{reportBusy ? "Sending…" : "Submit report"}</button></div>
              </div>}
              <Tool icon={blockedByMe ? <ShieldCheck size={18} /> : <Ban size={18} />} label={blockedByMe ? "Unblock user" : "Block user"} description={blockedByMe ? "Resume messages and calls" : "Pause messages and calls"} danger={!blockedByMe} disabled={blockedByMe === null || blockBusy} onClick={() => { setReportOpen(false); setConfirmBlock((was) => !was); }} />
              {blockedByMe === null && <p className="chat-profile-block-error" role="status">Block status unavailable. <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
              {confirmBlock && blockedByMe !== null && <div className="chat-profile-confirm" role="group" aria-label="Confirm block change"><p>{blockedByMe ? `Unblock ${name}? Messages and calls can resume.` : `Block ${name}? Messages and calls will pause; your friendship is kept for when you unblock.`}</p><div><button type="button" disabled={blockBusy} onClick={() => setConfirmBlock(false)}>Cancel</button><button type="button" disabled={blockBusy} onClick={() => void changeBlock()}>{blockBusy ? "Working…" : blockedByMe ? "Unblock" : "Block user"}</button></div></div>}
            </section>
            </>}
          </div>
        )}
      </div>
    </main>
  );
}

function styleName(key: BubbleStyleKey) {
  return BUBBLE_STYLES.find((style) => style.key === key)?.label ?? key;
}

function Tool({ icon, label, description, danger = false, disabled = false, onClick }: {
  icon: ReactNode; label: string; description: string; danger?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return <button type="button" className={`chat-profile-tool${danger ? " is-danger" : ""}`} onClick={onClick} disabled={disabled}>
    <span className="chat-profile-tool-icon" aria-hidden="true">{icon}</span>
    <span className="chat-profile-tool-copy"><strong>{label}</strong><small>{description}</small></span>
    <ChevronRight size={16} aria-hidden="true" />
  </button>;
}
