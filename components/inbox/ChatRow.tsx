"use client";

import { memo, useCallback, useRef } from "react";
import Image from "next/image";
import { PhoneMissed, Pin } from "lucide-react";
import MessageTicks from "@/components/MessageTicks";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";

export type ChatRowProps = {
  conversationId: string;
  avatarUserId: string;
  label: string;
  timestamp: string;
  previewText: string;
  unread: boolean;
  unreadCount: number;
  active: boolean;
  typing: boolean;
  /** Ticks render only on your own latest message, WhatsApp-style. */
  showTicks: boolean;
  deliveredAt: string | null;
  readAt: string | null;
  /** Pinned chats float to the top; the glyph mirrors WhatsApp's. */
  pinned: boolean;
  /**
   * The latest activity on this thread is a missed call, not a message.
   * WhatsApp paints that row red with a missed-call glyph — the icon, the
   * preview and the stamp all follow, so a glance says "they called" rather
   * than "they wrote".
   */
  missedCall?: boolean;
  /** Counterpart is verified — a boolean primitive, so the memo still holds. */
  verified?: boolean;
  /** Held row while its long-press action menu is open. */
  selected: boolean;
  /** Desktop: this row's conversation is the one shown in the preview pane.
      Primitive, like every other prop, so the memo keeps holding. */
  open?: boolean;
  onOpen: (conversationId: string) => void;
  /** Long-press / right-click: open the WhatsApp-style row menu. */
  onLongPress: (conversationId: string, anchor: { x: number; y: number }) => void;
};

/** How long a press has to stay down before it counts as a hold, matching the
    chat bubble menu's 450ms. */
const LONG_PRESS_MS = 420;

/**
 * One row of the chat list.
 *
 * Extracted and memoized because of how often the inbox re-renders for reasons
 * that have nothing to do with any individual row. Presence arrives as a whole
 * array of online ids, typing arrives per conversation, previews and unread
 * counts arrive as maps — and every one of those set a state value on the page
 * component, which re-rendered every row in the list. A row whose props are
 * unchanged now bails out at the memo boundary instead.
 *
 * Every prop is a primitive for that reason. Handing this component the
 * conversation row plus the `previews` and `onlineUserIds` collections would
 * re-render all of them whenever any entry changed, which is the situation the
 * memo exists to avoid.
 */
function ChatRowBase({
  conversationId,
  avatarUserId,
  label,
  timestamp,
  previewText,
  unread,
  unreadCount,
  active,
  typing,
  showTicks,
  deliveredAt,
  readAt,
  pinned,
  missedCall = false,
  verified = false,
  selected,
  open = false,
  onOpen,
  onLongPress,
}: ChatRowProps) {
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  /* Where the finger went down — the menu anchors there rather than on a
     hardcoded corner, so it appears next to the held row. */
  const anchorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  /* Bound here rather than as an inline arrow in the parent's map: an arrow
     created during render is a new function identity every time, which would
     invalidate the memo on every parent render and undo the whole point. */
  const handleOpen = useCallback(() => {
    /* A long-press that just fired must not also count as the tap that opens
       the conversation. */
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    onOpen(conversationId);
  }, [onOpen, conversationId]);

  const startPress = useCallback(
    (event: React.PointerEvent) => {
      anchorRef.current = { x: event.clientX, y: event.clientY };
      longPressed.current = false;
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = setTimeout(() => {
        longPressed.current = true;
        navigator.vibrate?.(18);
        onLongPress(conversationId, { ...anchorRef.current });
      }, LONG_PRESS_MS);
    },
    [conversationId, onLongPress]
  );

  const cancelPress = useCallback(() => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }, []);

  const handleContextMenu = useCallback(
    (event: React.MouseEvent) => {
      /* Desktop: right-click opens the same menu instead of the browser one. */
      event.preventDefault();
      cancelPress();
      longPressed.current = true;
      onLongPress(conversationId, { x: event.clientX, y: event.clientY });
      /* Release the swallow flag on the next tick so a subsequent ordinary
         click still opens the chat. */
      window.setTimeout(() => {
        longPressed.current = false;
      }, 0);
    },
    [conversationId, onLongPress, cancelPress]
  );

  return (
    <li>
      <button
        type="button"
        onClick={handleOpen}
        onPointerDown={startPress}
        onPointerUp={cancelPress}
        onPointerLeave={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={handleContextMenu}
        className={`chat-row${unread ? " is-unread" : ""}${
          selected ? " chat-row-selected" : ""
        }${open ? " is-open" : ""}`}
        aria-current={open ? "true" : undefined}
      >
        <span className="chat-row-avatar">
          <span className="chat-row-avatar-face">
            {/* DiceBear returns a small SVG. `fill` reserves a fixed square and
                keeps it centered/cropped inside the circular clipping frame. */}
            <Image
              src={generatedAvatarUrl(avatarUserId)}
              alt=""
              fill
              sizes="48px"
              unoptimized
              className="chat-row-avatar-image"
            />
          </span>
          <span
            className={`chat-row-presence ${active ? "is-online" : "is-offline"}`}
            role="img"
            aria-label={active ? "Active now" : "Offline"}
          />
        </span>

        <span className="chat-row-copy">
          <span className="chat-row-heading">
            <span className={`chat-row-title${unread ? " is-unread" : ""}`}>
              <span className="chat-row-name">{label}</span>
              {verified && <VerifiedBadge size="compact" userId={avatarUserId} />}
            </span>
            {pinned && (
              <Pin
                size={13}
                className="chat-row-pin"
                fill="currentColor"
                aria-label="Pinned chat"
              />
            )}
            <span
              className={`chat-row-time${
                missedCall ? " is-missed" : unread ? " is-unread" : ""
              }`}
            >
              {timestamp}
            </span>
          </span>

          <span className="chat-row-preview-line">
            {showTicks && !missedCall && (
              <span className="chat-row-ticks">
                <MessageTicks deliveredAt={deliveredAt} readAt={readAt} />
              </span>
            )}
            {missedCall && !typing && (
              <PhoneMissed
                size={15}
                className="chat-row-missed-icon"
                aria-label="Missed call"
              />
            )}
            <span
              className={`chat-row-preview-text${
                typing
                  ? " is-typing"
                  : missedCall
                    ? " is-missed"
                    : unread
                      ? " is-unread"
                      : ""
              }`}
            >
              {typing ? "typing..." : previewText}
            </span>
            {unread && (
              <span
                className={`chat-row-unread-badge notification-count${unreadCount <= 0 ? " is-dot" : ""}`}
                aria-label={unreadCount > 0 ? `${unreadCount} unread messages` : "Marked unread"}
              >
                {unreadCount > 0 ? (unreadCount > 99 ? "99+" : unreadCount) : ""}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

const ChatRow = memo(ChatRowBase);
export default ChatRow;
