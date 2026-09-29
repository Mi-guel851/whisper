-- ===========================================================================
-- Public feed: owners could not delete a post that other posts quote.
--
-- ROOT CAUSE
--
-- `delete_own_feed_post()` (202609240001) is correct: it checks auth.uid()
-- against author_id and deletes the row. But `public_feed_posts.quote_post_id`
-- is a self-reference declared `on delete set null` (202609170003). Deleting a
-- quoted post therefore makes Postgres run an UPDATE on every post that quotes
-- it, to null that column.
--
-- `enforce_blocked_keywords_trigger` is `before insert or update` with no
-- column list, so it fired on that internal UPDATE and re-scanned the quoting
-- post's body. Whenever that body matched a blocked keyword (e.g. one added
-- after the quote was written), it raised 23514
-- ("Your post was removed because it violates Whisper's community guidelines.")
-- and the whole DELETE rolled back. The owner saw a failed delete, and the
-- direct-delete fallback in the client fails the same way.
--
-- FIX (delete path only)
--
-- Restrict WHEN the trigger fires to the columns it actually inspects. The
-- trigger function is untouched, and every write of content is checked exactly
-- as before: INSERT, and any UPDATE that names `body` or `poll_options` (which
-- includes edit_own_feed_post()). Only updates that touch neither column —
-- the FK's `quote_post_id = null`, and view_count bumps — no longer re-run a
-- moderation check on text that did not change.
--
-- No policy, function, table or earlier migration is modified. RLS was not the
-- cause; the DELETE policy and the ownership check in the RPC are unchanged.
-- ===========================================================================

drop trigger if exists enforce_blocked_keywords_trigger on public.public_feed_posts;
create trigger enforce_blocked_keywords_trigger
  before insert or update of body, poll_options on public.public_feed_posts
  for each row execute function public.enforce_blocked_keywords();
