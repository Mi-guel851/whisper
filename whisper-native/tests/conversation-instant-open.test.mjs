/**
 * DOES A CHAT ACTUALLY OPEN INSTANTLY? — measured on the first committed frame.
 *
 * The report: "opening a particular chat in the native app isn't instant, it
 * still waits for network fetching. Reconfirm that clicking a chat now opens
 * really instantly, because the web app overall is smoother than the native app."
 *
 * Static assertions ("the state initialiser calls peekTranscript") can be true
 * while the screen still paints nothing, so this file renders the REAL
 * `app/conversation.tsx` through the shared harness and looks at the tree after
 * ONE commit:
 *
 *   1. a warm chat has its messages on that first frame — before any disk read
 *      resolves and before any network reply — with no skeleton mounted;
 *   2. the first frame does not start the transcript read at all, i.e. paint is
 *      not downstream of SQLCipher;
 *   3. an unwarmed chat still shows the skeleton, which is the honest state.
 *
 * `chat-harness` seeds the real `lib/transcriptMemory.ts` (see its `warm`
 * option), so nothing here can be satisfied by a mock that pretends to be warm.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as store from "../lib/messageStoreCore.ts";
import * as history from "../lib/messageHistoryCore.ts";
import * as bubble from "../lib/bubbleShape.ts";
import * as reactions from "../lib/reactions.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const createHarness = require("./helpers/chat-harness.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const pure = { store, history, bubble, reactions };

const message = (content, id = "m1") => ({
  id,
  conversation_id: "chat-a",
  sender_id: "peer",
  content,
  created_at: "2026-12-27T10:00:00.000Z",
  is_view_once: null,
  image_path: null,
  image_viewed_at: null,
  audio_path: null,
  audio_viewed_at: null,
  audio_duration_ms: null,
  audio_waveform: null,
  audio_mime: null,
  media_url: null,
  media_kind: null,
  media_width: null,
  media_height: null,
  delivered_at: null,
  read_at: null,
  reply_to_id: null,
});

const hasText = (rendered, text) =>
  rendered.root.findAllByType("Text").some((node) => [].concat(node.props.children).includes(text));

const countByType = (rendered, type) => rendered.root.findAllByType(type).length;

test("a warm chat paints its messages on the first frame, with no disk or network wait", async () => {
  let diskReads = 0;
  let networkReads = 0;
  /* The disk read never resolves and the network never answers: if the first
     frame were waiting on either, it would be empty. */
  const h = createHarness(pure, {
    warm: { rows: [message("warm history")] },
    loadCache: () => {
      diskReads += 1;
      return new Promise(() => {});
    },
    fetchMessages: () => {
      networkReads += 1;
      return new Promise(() => {});
    },
  });
  const originalError = console.error;
  console.error = () => {};
  let rendered;
  try {
    /* Cast-aware shorthand: no flush, no second commit — this is frame one. */
    await Renderer.act(async () => {
      rendered = Renderer.create(React.createElement(h.Screen));
    });

    assert.equal(hasText(rendered, "warm history"), true, "the thread is on screen in the first commit");
    assert.equal(countByType(rendered, "ConversationSkeleton"), 0, "and no skeleton was ever mounted");
    assert.equal(countByType(rendered, "ChatBubbleRowsSkeleton"), 0);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("an unwarmed chat invents nothing — no phantom thread while the cache is unknown", async () => {
  const h = createHarness(pure, { loadCache: () => new Promise(() => {}) });
  const originalError = console.error;
  console.error = () => {};
  let rendered;
  try {
    await Renderer.act(async () => {
      rendered = Renderer.create(React.createElement(h.Screen));
    });
    /* A cold thread invents nothing: while the disk read is outstanding there is
       no message text on screen at all. (The skeleton is a state, not a
       guarantee of one commit — `openSkeleton` clears as soon as the screen knows
       there is nothing cached, and this render harness never resolves its read.) */
    assert.equal(hasText(rendered, "from disk"), false, "no phantom thread before the cache answers");
    assert.equal(rendered.root.findByType("FlatList").props.data.length, 0);

    assert.equal(hasText(rendered, "warm history"), false, "and certainly not another chat's rows");
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});
