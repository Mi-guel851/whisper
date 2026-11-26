"use client";
import LinkifiedText from "@/components/LinkifiedText";
import WebsitePreview from "@/components/WebsitePreview";
import { useLocalePreferences } from "@/lib/localePreferences";

import { memo, useEffect, useMemo, useState } from "react";
import { Languages } from "lucide-react";
import { parseFeedBody } from "@/lib/feed";
import {
  translateFeedPost,
  translationWorthwhile,
} from "@/lib/feedTranslate";

/**
 * A post's text: hashtags tappable, mentions styled, translation on offer.
 *
 * Hashtags filter the feed (`onHashtag` hands the tag to the page's search);
 * mentions are coloured but inert, because anonymous names are not
 * addressable — see `parseFeedBody`. The split is memoised per body, so a
 * re-render caused by a like landing elsewhere doesn't re-tokenise text.
 *
 * Translation renders *below* the source, X style: the original stays mounted
 * and the translation is an addition with its own toggle, never a replacement.
 * Two things can trigger it — the inline "Translate" control under the text,
 * and the overflow menu's "Translate post", which arrives as a bumped
 * `translateNonce`. Both funnel into the same cached fetch.
 */

type FeedBodyProps = {
  postId: string;
  body: string;
  /** Detected post language (BCP-47 primary). Used to offer translation when it differs from viewer language. */
  detectedLanguage?: string | null;
  /** Bumped by the page when the menu requests a translation. */
  translateNonce: number;
  /** Size variant — roots read larger than replies, as before. */
  size?: "root" | "reply";
  onHashtag: (tag: string) => void;
  onOpen?: () => void;
};

function FeedBodyContent({ postId, body, detectedLanguage, translateNonce, onHashtag, onOpen, target }: FeedBodyProps & {target:string}) {
  const segments = useMemo(() => parseFeedBody(body), [body]);
  const worthwhile = useMemo(() => translationWorthwhile(body, target, detectedLanguage), [body, target, detectedLanguage]);

  const [expanded, setExpanded] = useState(false);
  const [translated, setTranslated] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const translating = expanded && translated === null && !failed;

  /* The menu's request lands here: expand and translate, once per bump. */
  const [servedNonce, setServedNonce] = useState(0);
  const [translationScope, setTranslationScope] = useState(`${postId}:${target}:${body}`);
  if (translationScope !== `${postId}:${target}:${body}`) {
    setTranslationScope(`${postId}:${target}:${body}`);
    setServedNonce(translateNonce);
    setTranslated(null); setFailed(false); setExpanded(translateNonce > 0);
  } else if (translateNonce > servedNonce) {
    setServedNonce(translateNonce);
    setExpanded(true);
  }

  useEffect(() => {
    if (!expanded || translated !== null || failed) return;
    let active = true;
    void translateFeedPost(postId, body, target).then((result) => {
      if (!active) return;
      if (result.ok) setTranslated(result.text);
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [expanded, translated, failed, postId, body, target]);

  return (
    <div className="feed-body-block">
      <p dir="auto" lang={detectedLanguage??undefined}
        className={`feed-body mt-1 whitespace-pre-wrap break-words leading-normal ${onOpen ? "cursor-pointer" : ""}`}
        role={onOpen ? "link" : undefined}
        tabIndex={onOpen ? 0 : undefined}
        aria-label={onOpen ? "Open post and replies" : undefined}
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest("button, a") && !window.getSelection()?.toString()) {
            event.stopPropagation();
            onOpen?.();
          }
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onOpen?.();
          }
        }}
      >
        {segments.map((segment, index) =>
          segment.kind === "hashtag" ? (
            <button
              key={index}
              type="button"
              onClick={(event) => { event.stopPropagation(); onHashtag(segment.tag); }}
              className="feed-hashtag"
              aria-label={`Show posts tagged ${segment.text}`}
            >
              {segment.text}
            </button>
          ) : segment.kind === "mention" ? (
            <span key={index} className="feed-mention">
              {segment.text}
            </span>
          ) : (
            <span key={index}><LinkifiedText text={segment.text}/></span>
          )
        )}
      </p>

      <WebsitePreview text={body} />
      {worthwhile && !expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="feed-translate-link"
        >
          <Languages size={13} aria-hidden />
          Translate post
        </button>
      )}

      {expanded && (
        <div className="feed-translation" role="status">
          {translating ? (
            <span className="feed-translation-pending">Translating…</span>
          ) : translated ? (
            <>
              <p dir="auto" lang={target} className="feed-translation-text"><LinkifiedText text={translated}/></p>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="feed-translate-link"
              >
                Show original
              </button>
            </>
          ) : failed ? (
            <>
              <span className="feed-translation-pending">
                Couldn&apos;t translate that right now.
              </span>
              <button
                type="button"
                onClick={() => {setFailed(false);}}
                className="feed-translate-link"
              >
                Try again
              </button>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function FeedBodyBase(props:FeedBodyProps){
 const {locale,owner}=useLocalePreferences();
 return <FeedBodyContent key={JSON.stringify([owner,props.postId,props.body,locale])} {...props} target={locale}/>;
}
export const FeedBody = memo(FeedBodyBase);
export default FeedBody;
