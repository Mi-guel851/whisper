"use client";
import { showFeedTimestamp } from "@/shared/feedPresentation";

import { motion } from "framer-motion";
import { useFirstFeedEntrance } from "./FirstFeedEntrance";
import { memo } from "react";
import { usePostImpressionRef, usePostViewCount } from "@/lib/useFeedImpressions";
import Link from "next/link";
import { openAiForPost } from "@/shared/aiContext";
import { Clock3, MoreHorizontal, Repeat2 } from "lucide-react";
import { useAnonNames } from "@/lib/anonNames";
import {
  authorProfileHref,
  compactCount,
  countDescendants,
  fullPostDate,
  timeAgo,
  topicMeta,
  type FeedPostNode,
} from "@/lib/feed";
import { isCreatorPost, OFFICIAL_IDENTITY } from "@/lib/creator";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import FeedAvatar from "./FeedAvatar";
import OfficialBadge from "./OfficialBadge";
import FeedActionBar from "./FeedActionBar";
import FeedBody from "./FeedBody";
import FeedQuoteCard from "./FeedQuoteCard";
import FeedReplyComposer from "./FeedReplyComposer";
import FeedImageWhisper from "./FeedImageWhisper";
import FeedOrdinaryPhoto from "./FeedOrdinaryPhoto";
import FeedPoll from "./FeedPoll";
import type { FeedController } from "./types";

/** Each reply branch expands independently; an open ancestor never opens siblings
 * or grandchildren. Indentation is capped for narrow screens. */

const AVATAR_ROOT = 42;
const AVATAR_REPLY = 34;

function formatReplyHandle(name: string, official: boolean): string {
  if (official) return `@${OFFICIAL_IDENTITY.name}`;
  const trimmed = name.trim();
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

type FeedPostCardProps = {
  node: FeedPostNode;
  firstEntranceIds?: string[];
  controller: FeedController;
  depth: number;
  /** Post id & author of the post being directly answered — renders X's "Replying to" line. */
  parentPostId?: string;
  parentAuthorId?: string;
  /** Whether that parent is an official post, so the line says "@Whisper". */
  parentOfficial?: boolean;
  parentAuthorName?: string;
  /** Root post id & author where the thread started — shown alongside parent on nested replies. */
  rootPostId?: string;
  rootAuthorId?: string;
  rootOfficial?: boolean;
  rootAuthorName?: string;
  /** Draws the incoming top avatar rail segment when directly connected below its parent. */
  connectFromAbove?: boolean;
  /** Separates independent sibling sub-threads under a post cleanly. */
  separateAbove?: boolean;
  /** Ref callback that registers a root card for impression counting. */
  impressionRef?: (node: HTMLElement | null) => void;
  /**
   * The post a `?post=` share link pointed at, pulsed so the reader can find it.
   *
   * Threaded through the recursion rather than resolved to a boolean by the page,
   * because a shared link routinely points at a *reply* — and a page that can only
   * mark roots would scroll to the right post and then highlight nothing.
   */
  highlightId?: string | null;
  /**
   * The post the reader actually opened, on a permalink.
   *
   * X prints the *full* stamp — "7:42 PM · Sep 16, 2026" — on a post's detail
   * view, because that view is read slowly and "5h" is not what it is for. The
   * web had only a `title=` tooltip carrying that string, which a phone can
   * never show, so a conversation opened from a share link looked like it had no
   * date at all. The app has always printed it (FeedCard's `isFocal` branch), and
   * the two clients are supposed to be indistinguishable.
   *
   * An id rather than a boolean, threaded through the recursion, for the same
   * reason `highlightId` is: a share link usually points at a reply, and a page
   * that could only mark roots would date the wrong card.
   */
  focalId?: string | null;
};

function FeedPostCardBase({
  node,
  firstEntranceIds,
  controller,
  depth,
  parentPostId,
  parentAuthorId,
  parentOfficial = false,
  parentAuthorName,
  rootPostId,
  rootAuthorId,
  rootOfficial = false,
  rootAuthorName,
  connectFromAbove = false,
  separateAbove = false,
  impressionRef,
  highlightId = null,
  focalId = null,
}: FeedPostCardProps) {
  const entrance = useFirstFeedEntrance(node.id, firstEntranceIds);
  const automaticImpressionRef = usePostImpressionRef();
  const viewCount = usePostViewCount(node.id, node.view_count ?? 0);
  const isRoot = depth === 0;
  const highlighted = highlightId === node.id;
  /* Deliberately *not* gated on `showFeedTimestamp`: a feed card drops its
     compact "5h" after a day, but a permalink is the permanent record of when
     something was said and keeps its date for as long as the post exists. */
  const isFocal = focalId === node.id;
  const isMine = node.author_id === controller.myId;
  /* Decided from `author_role` as returned by the database, which refuses to
     store the creator value for anyone not on the server-side allowlist. Nothing
     the client holds can turn this on. */
  const official = isCreatorPost(node);
  /* Coalesced into one batch query across the thread. */
  const nameOf = useAnonNames([node.author_id, parentAuthorId, rootAuthorId]);
  const authorName = node.is_anonymous === false
    ? node.author_username || nameOf(node.author_id)
    : nameOf(node.author_id);
  const publicDisplayName = node.is_anonymous === false ? node.author_display_name?.trim() : "";
  const visibleAuthorName = publicDisplayName || authorName;
  const effectiveRootPostId = isRoot ? node.id : rootPostId;
  const effectiveRootAuthorId = isRoot ? node.author_id : rootAuthorId;
  const effectiveRootOfficial = isRoot ? official : rootOfficial;
  const effectiveRootAuthorName = isRoot ? authorName : rootAuthorName;
  const parentHandle = parentAuthorId
    ? formatReplyHandle(parentAuthorName ?? nameOf(parentAuthorId), parentOfficial)
    : null;
  const showOriginHandle = Boolean(
    depth >= 2 &&
      parentAuthorId &&
      effectiveRootAuthorId &&
      effectiveRootAuthorId !== parentAuthorId &&
      effectiveRootPostId &&
      effectiveRootPostId !== parentPostId
  );
  const originHandle = showOriginHandle && effectiveRootAuthorId
    ? formatReplyHandle(effectiveRootAuthorName ?? nameOf(effectiveRootAuthorId), effectiveRootOfficial)
    : null;

  const likeCount = controller.likeCount[node.id] ?? node.like_count ?? 0;
  const liked = controller.liked[node.id] ?? node.viewer_liked ?? false;
  const repostCount = controller.repostCount[node.id] ?? node.repost_count ?? 0;
  const reposted = controller.reposted[node.id] ?? node.viewer_reposted ?? false;
  const saved = controller.savedIds === null ? null : controller.savedIds.has(node.id);
  const quoteRef = node.quote_post_id ?? null;
  /* `undefined` while the page resolves it, `null` once it's known gone. */
  const quoted = quoteRef ? controller.quotes[node.id] : undefined;

  const children = node.children;
  const replyCount =
    Math.max(node.reply_count ?? 0, isRoot ? countDescendants(node) : children.filter(child => child.send_state !== "failed").length);
  const isReplyOpen = Boolean(controller.replyOpen[node.id]);
  const isExpanded = Boolean(controller.expanded[node.id]);
  const isThreadLoading = Boolean(controller.threadLoading[node.id]);
  const visibleChildren = isExpanded ? children : [];

  const topic = isRoot ? topicMeta(node.topic) : null;

  const pollOptions = node.poll_options;
  const pollCounts = controller.pollCounts[node.id] ?? node.poll_counts ?? [];
  const pollChoice = controller.pollChoice[node.id] ?? node.viewer_vote ?? null;

  const imageState =
    controller.imageState[node.id] ?? (node.viewer_image_viewed ? "spent" : "locked");

  /* The viewer's relationship to this author, as the server computed it for
     this page (`friend_states_for`). One read, used by both the header
     control and the label below it. */
  const friendState: "none" | "outgoing" | "incoming" | "friends" =
    controller.friendStates?.[node.author_id] ?? "none";

  /* The rail is drawn whenever something renders below this post in the same
     column — a reply, the composer that will become one, or the spinner that
     precedes them. */
  const hasRail = visibleChildren.length > 0 || isReplyOpen || isThreadLoading;

  // Unloaded branches still expose their server-provided reply count.
  const canToggleThread = replyCount > 0 || children.length > 0;

  /* Where the profile icon goes.
   *
   * The row's own `/u/<username>` (the string the database writes from the
   * author's profile), so the avatar is the one control that opens a person's
   * profile. Two exceptions, both because `/u/<name>` would be the wrong
   * destination: your own posts open your profile page, and an official post
   * opens the Whisper account. A row with no link at all renders the avatar
   * unlinked rather than guessing. */
  const profileHref = official
    ? "/official"
    : isMine
      ? "/profile"
      : authorProfileHref(node.whisper_link, node.author_id);


  /* The reply gesture, in order of preference.
   *
   *   1. The reply card, when the surface can show one (the timeline). This is
   *      Facebook's gesture and it keeps the reader in the feed: the post, its
   *      replies and a box to type in, floating over the timeline.
   *   2. On a permalink (`conversationMode`) the conversation is already on the
   *      page, so the sheet would be a second copy of it: open the thread and
   *      bring the inline composer up instead.
   *   3. On a surface with neither, fall back to the old behaviour of opening
   *      the post.
   *
   * Idempotent on every branch, so a tap on an already-open post is a no-op
   * rather than a surprise collapse. */
  const openConversation = () => {
    if (controller.onOpenReplies) {
      controller.onOpenReplies(node.id);
      return;
    }
    if (!controller.conversationMode && controller.onOpenPost) {
      controller.onOpenPost(node.id);
      return;
    }
    if (canToggleThread && !isExpanded) controller.onToggleThread(node.id);
    if (!isReplyOpen) controller.onToggleReplyBox(node.id);
  };

  return (
    <motion.article {...entrance} data-spring-press
      onClick={(event) => {
        if (!controller.onOpenPost || node.send_state) return;
        const target = event.target as HTMLElement;
        if (target.closest("button, a, input, textarea, select, [role='dialog']") ||
            target.closest("[data-post-id]") !== event.currentTarget ||
            window.getSelection()?.toString()) return;
        controller.onOpenPost(node.id);
      }}
      style={depth === 0 ? { contentVisibility: "auto", containIntrinsicSize: "auto 240px" } : undefined}
      data-post-id={node.id}
      data-author-id={node.author_id}
      className={`${isRoot ? "feed-post" : "feed-post feed-post-reply"}${
        separateAbove ? " feed-post-reply-separated" : ""
      }${highlighted ? " is-highlighted" : ""}${official ? " feed-post-official" : ""}`}
    >
      {/* X's context line: a post that reached the feed through your repost
          says so above the card, and the card below keeps showing the person
          who actually wrote it. */}
      {isRoot && reposted && (
        <p className="feed-repost-context">
          <Repeat2 size={13} strokeWidth={2.6} aria-hidden />
          You reposted
        </p>
      )}

      <div
        className="flex gap-3"
        ref={impressionRef ?? automaticImpressionRef}
        data-impression-post-id={node.id}
        data-impression-author-id={node.author_id ?? undefined}
      >
        <div className="relative flex shrink-0 flex-col items-center">
          {connectFromAbove && <span aria-hidden className="feed-thread-rail-top" />}
          {profileHref ? (
            /* The profile icon is the only thing on the card that opens who
               wrote it. Everything else on this row — the name, the timestamp,
               the body — stays inert, and the CTA below stays the write path. */
            <Link
              href={profileHref}
              className="feed-avatar-link"
              aria-label={`Open ${
                official ? OFFICIAL_IDENTITY.name : visibleAuthorName
              }'s profile`}
            >
              <FeedAvatar
                authorId={node.author_id}
                size={isRoot ? AVATAR_ROOT : AVATAR_REPLY}
                official={official}
                imageUrl={node.is_anonymous === false ? node.author_avatar_url : null}
              />
            </Link>
          ) : (
            <FeedAvatar
              authorId={node.author_id}
              size={isRoot ? AVATAR_ROOT : AVATAR_REPLY}
              official={official}
              imageUrl={node.is_anonymous === false ? node.author_avatar_url : null}
            />
          )}
          {hasRail && <span aria-hidden className="feed-thread-rail" />}
        </div>

        <div className="min-w-0 flex-1 pb-0.5">
          <div className="feed-post-head">
            {controller.onOpenPost ? (
              <Link href={`/post/${encodeURIComponent(node.id)}`} className="feed-author truncate font-black hover:underline" aria-label="Open conversation">
                {official ? OFFICIAL_IDENTITY.name : visibleAuthorName}
              </Link>
            ) : (
              <span className="feed-author truncate font-black">{official ? OFFICIAL_IDENTITY.name : visibleAuthorName}</span>
            )}
            {official && <OfficialBadge />}
            {/* Moderator-approved verification, computed by the feed readers.
                Never for official posts (they carry their own mark) and never
                from anything the client holds. */}
            {!official && <VerifiedBadge size="compact" userId={node.author_id} />}
            {node.featured === true && (
              <span
                className="feed-featured-tag shrink-0"
                title="Marked as featured by its verified author"
              >
                ✦ Featured
              </span>
            )}
            <span className="feed-dot shrink-0" aria-hidden>
              ·
            </span>
            {showFeedTimestamp(node.created_at) ? (<time
              dateTime={node.created_at}
              title={fullPostDate(node.created_at)}
              className="feed-time shrink-0 text-[13px] font-medium"
            >
              {timeAgo(node.created_at)}
            </time>) : null}
            {topic && (
              <span className="feed-topic-tag">
                <span aria-hidden>{topic.emoji}</span>
                {topic.label}
              </span>
            )}

            {/* Friend state, server-determined per loaded page. Hidden on
                official posts and on the viewer's own posts. Existing friends
                get a compact label in the far-right header slot below. */}
            {!official && !isMine && controller.onFriendAction && friendState !== "friends" && (
              <FriendButton
                state={friendState}
                authorId={node.author_id}
                onAction={controller.onFriendAction}
              />
            )}

            {/* X's overflow slot: in the header, at the far edge, where the
                thumb already goes for "what can I do with this post". It ends
                the header line instead of the action row, which is what lets
                that row be four evenly spaced counts. */}
            <span className="feed-head-trailing">
              {!official && !isMine && friendState === "friends" && (
                <span className="feed-friends-badge" aria-label="You are friends">friends</span>
              )}
              <button
                type="button"
                onClick={() => controller.onOpenMenu(node)}
                aria-label="More options"
                aria-haspopup="dialog"
                className="feed-head-more shrink-0"
              >
                <MoreHorizontal size={17} strokeWidth={2.4} />
              </button>
            </span>
          </div>
          {publicDisplayName && node.author_username && (
            <div className="feed-author-handle">@{node.author_username.replace(/^@/, "")}</div>
          )}

          {/* X-style orientation line on every reply: shows who is being
              answered directly, and on deeper nested replies also anchors where
              the conversation started (`and @Origin`) so context is never lost. */}
          {parentHandle && depth >= 1 && (
            <p className="feed-replying-to mt-0.5 truncate text-[13px]">
              Replying to{" "}
              {parentPostId ? (
                <Link
                  href={`/post/${encodeURIComponent(parentPostId)}`}
                  className="feed-replying-to-name font-bold hover:underline"
                >
                  {parentHandle}
                </Link>
              ) : (
                <span className="feed-replying-to-name font-bold">{parentHandle}</span>
              )}
              {originHandle && (
                <>
                  {" and "}
                  {effectiveRootPostId ? (
                    <Link
                      href={`/post/${encodeURIComponent(effectiveRootPostId)}`}
                      className="feed-replying-to-name font-bold hover:underline"
                    >
                      {originHandle}
                    </Link>
                  ) : (
                    <span className="feed-replying-to-name font-bold">{originHandle}</span>
                  )}
                </>
              )}
            </p>
          )}

          <FeedBody
            onOpen={controller.onOpenPost && !node.send_state ? () => controller.onOpenPost?.(node.id) : undefined}
            postId={node.id}
            body={node.body}
            detectedLanguage={node.detected_language}
            translateNonce={controller.translateNonce[node.id] ?? 0}
            size={isRoot ? "root" : "reply"}
            onHashtag={controller.onHashtag ?? (() => {})}
          />

          {quoteRef && (
            <FeedQuoteCard
              quoted={quoted === undefined ? undefined : quoted}
              onOpen={controller.onOpenPost ?? (() => {})}
            />
          )}

          {node.has_image &&
            /* The row says which it is. `photo_view_once === false` is an
               ordinary photo — shown as a photograph, opened without spending
               anything. Anything else is a whisper, including a row from a
               deployment that never stored the choice. */
            (node.photo_view_once === false ? (
              <FeedOrdinaryPhoto
                postId={node.id}
                alt="Photo"
                photoCount={node.local_photo_urls?.length ?? 1 + (node.additional_image_previews?.length ?? 0)}
                localUrls={node.local_photo_urls}
                onOpen={(index) => controller.onOpenOrdinaryPhoto(node.id, index)}
              />
            ) : (
              <FeedImageWhisper
                preview={node.image_preview ?? null}
                state={imageState}
                isAuthor={isMine}
                onOpen={() => controller.onOpenImage(node.id)}
              />
            ))}

          {pollOptions && pollOptions.length >= 2 && (
            <FeedPoll
              options={pollOptions}
              counts={pollCounts}
              choice={pollChoice}
              pending={Boolean(controller.pollPending[node.id])}
              expiresAt={node.expires_at ?? null}
              onVote={(optionIndex) => controller.onVote(node.id, optionIndex)}
              reducedMotion={controller.reducedMotion}
            />
          )}

          {/* Only root posts carry the author's Whisper link. Repeating it on
              every reply would turn a thread into a wall of identical CTAs.

              Same link it has always pointed at — the author's `/u/<username>` —
              with the flag that opens the send box there. Tapping this line is
              "write to them"; tapping the avatar above is "look at them". */}


          {/* Send state. A clock while the request is in flight, and a real
              Retry button if it failed — the post stays on screen either way,
              because silently removing something the author watched appear is
              worse than showing one that did not go through. */}
          {node.send_state && (
            <div
              className="mt-2 flex items-center gap-2 text-[11.5px] font-semibold"
              role={node.send_state === "failed" ? "alert" : "status"}
            >
              {node.send_state === "sending" ? (
                <>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-purple-400/70" aria-hidden />
                  <span className="theme-text-muted">Posting…</span>
                </>
              ) : (
                <>
                  <span style={{ color: "var(--theme-error)" }}>Couldn&apos;t post</span>
                  <button
                    type="button"
                    onClick={() => controller.onRetryPost?.(node.id)}
                    className="underline underline-offset-2"
                    style={{ color: "var(--theme-error)" }}
                  >
                    Retry
                  </button>
                </>
              )}
            </div>
          )}

          {/* X's detail-view stamp, sitting where the app puts it too: under the
              post, above the action row, on its own hairline. Not a tooltip —
              the phone this was reported from cannot hover. */}
          {isFocal && (
            <time
              dateTime={node.created_at}
              className="feed-focal-time"
            >
              {fullPostDate(node.created_at)}
            </time>
          )}

          <FeedActionBar
            replyCount={replyCount}
            repostCount={repostCount}
            likeCount={likeCount}
            viewCount={viewCount}
            liked={liked}
            reposted={reposted}
            saved={saved}
            active={isExpanded || isReplyOpen}
            reducedMotion={controller.reducedMotion}
            onReply={openConversation}
            onRepost={() => controller.onOpenRepost(node)}
            onLike={() => controller.onToggleLike(node.id)}
            onViews={() => controller.onOpenAnalytics(node)}
            onBookmark={() => controller.onToggleSave(node)}
            onShare={() => controller.onShare(node)}
            onAskAi={node.send_state ? undefined : () => openAiForPost(node.id, node.body)}
            reaction={controller.reaction ? controller.reaction[node.id] ?? null : undefined}
            onReact={
              controller.onReact
                ? (next) => controller.onReact!(node.id, next)
                : undefined
            }
          />

          {isReplyOpen && (
            <FeedReplyComposer
              postId={node.id}
              value={controller.replyText[node.id] || ""}
              sending={Boolean(controller.replySending[node.id])}
              isAnonymous={controller.replyAnonymous?.[node.id] ?? true}
              replyCost={controller.replyCost}
              replyingTo={formatReplyHandle(authorName, official)}
              onChange={controller.onReplyTextChange}
              onToggleIdentity={() => controller.onToggleReplyIdentity?.(node.id)}
              onSend={controller.onRequestSend}
              onCancel={() => controller.onToggleReplyBox(node.id)}
            />
          )}
        </div>
      </div>

      {/* Fetching a thread is a round trip, and on a slow connection the tap
          would otherwise look ignored. The reply rows shimmer in the exact
          indent and rhythm the settled thread uses (34px faces under the
          same depth rule), so the replies land where the placeholders are
          already standing. */}
      {isThreadLoading && visibleChildren.length === 0 && (
        <div
          role="status"
          aria-label={`Loading ${replyCount === 1 ? "reply" : "replies"}`}
          className="pt-3 pb-1"
          style={{ paddingLeft: depth === 0 ? "0.25rem" : 0 }}
        >
          <span className="sr-only">Loading {replyCount === 1 ? "reply" : "replies"}</span>
          <div aria-hidden="true">
            {Array.from({ length: 2 }, (_, row) => (
              <div key={row} className="flex gap-3 py-2">
                <div className="skeleton h-[34px] w-[34px] shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2 pt-1">
                  <div className="skeleton h-3 w-24 rounded-full" />
                  <div className="skeleton h-3 rounded-full" style={{ width: row === 0 ? "88%" : "64%" }} />
                  <div className="mt-2 flex items-center justify-between px-1">
                    <div className="skeleton h-4 w-8 rounded-full" />
                    <div className="skeleton h-4 w-8 rounded-full" />
                    <div className="skeleton h-4 w-8 rounded-full" />
                    <div className="skeleton h-4 w-5 rounded-full" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {visibleChildren.length > 0 && (
        /* Indent 4px once at depth 0 so 34px reply avatars share the exact 21px
           vertical centerline of the 42px root avatar; deeper levels stay at 0px
           so arbitrarily deep threads never shift right or clip horizontally. */
        <div className={depth === 0 ? "feed-thread-children" : "feed-thread-branch"}>
          {depth === 0 && <p className="feed-replies-divider">Showing replies</p>}

          {visibleChildren.map((child, childIndex) => (
            <FeedPostCard
              key={child.id}
              node={child}
              controller={controller}
              depth={depth + 1}
              parentPostId={node.id}
              parentAuthorId={node.author_id}
              parentOfficial={official}
              parentAuthorName={authorName}
              rootPostId={effectiveRootPostId}
              rootAuthorId={effectiveRootAuthorId}
              rootOfficial={effectiveRootOfficial}
              rootAuthorName={effectiveRootAuthorName}
              connectFromAbove={childIndex === 0}
              separateAbove={childIndex > 0}
              highlightId={highlightId}
              focalId={focalId}
            />
          ))}

          {controller.threadHasMore?.[node.id] && (
            <button type="button" disabled={isThreadLoading} onClick={() => controller.onLoadMoreThread?.(node.id)} className="feed-show-more">
              {isThreadLoading ? "Loading replies…" : "Load more replies"}
            </button>
          )}

          {/* Closing from the bottom of a long thread saves scrolling back up
              to the reply icon that opened it. */}
          {isExpanded && (
            <button
              type="button"
              onClick={() => controller.onToggleThread(node.id)}
              className="feed-show-more"
            >
              Hide {compactCount(replyCount)} {replyCount === 1 ? "reply" : "replies"}
            </button>
          )}
        </div>
      )}
    </motion.article>
  );
}

/**
 * The per-card friend affordance. State comes from `friend_states_for`
 * (server-computed); the button never trusts a locally-invented friendship.
 * The dialog already prints the state on the plate it belongs to, so this is
 * the control, not the status line:
 *
 *   person + plus   not friends (tap to send a request)
 *   amber clock     request pending (tap is a no-op; the cooldown is server-side)
 *   filled plate    they asked first (tap accepts)
 *   (no control)    friends — the word "friends" sits under the name instead
 *
 * The mark is drawn here rather than taken from the icon set: the request is
 * "a head with a plus at its side", and at 16px a stock `UserPlus` — whose
 * plus is a separate stroked cross floating in a 24-unit grid — reads as a
 * head *and* a cross rather than one glyph.
 */
function FriendAddMark({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      focusable="false"
    >
      {/* Head. */}
      <circle cx="9" cy="7.4" r="3.5" stroke="currentColor" strokeWidth="1.9" />
      {/* Shoulders, left open where the plus lands so the two never collide. */}
      <path
        d="M3.2 19.7c0-3.35 2.6-5.55 5.8-5.55 1.05 0 2.02.25 2.83.7"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* The plus, at the side of the head — lower-right, where a badge sits. */}
      <path
        d="M17.6 13.9v6.4M14.4 17.1h6.4"
        stroke="currentColor"
        strokeWidth="2.15"
        strokeLinecap="round"
      />
    </svg>
  );
}

function FriendButton({
  state,
  authorId,
  onAction,
}: {
  state: "none" | "outgoing" | "incoming" | "friends";
  authorId: string;
  onAction: (authorId: string) => void;
}) {
  const label =
    state === "outgoing"
      ? "Friend request pending"
      : state === "incoming"
        ? "Respond to their friend request"
        : "Add friend";

  /* Pending requests are the one non-interactive state: the cooldown lives
     server-side, so a second tap cannot do anything but burn a request. */
  const interactive = state !== "outgoing";

  return (
    <button
      type="button"
      className={`feed-friend-btn shrink-0${
        state === "outgoing" ? " is-pending" : state === "incoming" ? " is-incoming" : ""
      }`}
      onClick={() => {
        if (interactive) onAction(authorId);
      }}
      aria-label={label}
      title={label}
      aria-disabled={!interactive || undefined}
    >
      {state === "outgoing" ? (
        <Clock3 size={14} strokeWidth={2.5} aria-hidden />
      ) : (
        <FriendAddMark />
      )}
    </button>
  );
}

export const FeedPostCard = memo(FeedPostCardBase);
export default FeedPostCard;


