/** Additive, transactional migrations. Never replace an account database. */
export const LOCAL_SCHEMA_VERSION = 2;
export const MIGRATIONS = [
  `
 CREATE TABLE IF NOT EXISTS messages(conversation_id TEXT NOT NULL,id TEXT NOT NULL,sent_at INTEGER NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),
 sender_id TEXT GENERATED ALWAYS AS (json_extract(body,'$.sender_id')) VIRTUAL,
 client_id TEXT GENERATED ALWAYS AS (json_extract(body,'$.client_id')) VIRTUAL,
 reply_to_id TEXT GENERATED ALWAYS AS (json_extract(body,'$.reply_to_id')) VIRTUAL,
 read_at TEXT GENERATED ALWAYS AS (json_extract(body,'$.read_at')) VIRTUAL,
 delivered_at TEXT GENERATED ALWAYS AS (json_extract(body,'$.delivered_at')) VIRTUAL,
 edited_at TEXT GENERATED ALWAYS AS (json_extract(body,'$.edited_at')) VIRTUAL,
 PRIMARY KEY(conversation_id,id));
 CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id,sent_at DESC,id DESC);
 CREATE INDEX IF NOT EXISTS messages_client ON messages(client_id);
 CREATE INDEX IF NOT EXISTS messages_replies ON messages(reply_to_id);
 CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY NOT NULL,peer_id TEXT NOT NULL,stamp TEXT NOT NULL,body TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS conversations_recent ON conversations(revoked,stamp DESC,id DESC);
 CREATE TABLE IF NOT EXISTS snapshots(cache_key TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS whispers(id TEXT PRIMARY KEY NOT NULL,stamp TEXT NOT NULL,body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS whispers_time ON whispers(stamp DESC,id DESC);
 CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL,user_id TEXT NOT NULL,emoji TEXT NOT NULL,created_at TEXT,PRIMARY KEY(message_id,user_id));
 CREATE TABLE IF NOT EXISTS drafts(conversation_id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS conversation_preferences(conversation_id TEXT PRIMARY KEY NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,forced_unread INTEGER NOT NULL DEFAULT 0,anchor_id TEXT);
 CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sync_state(key TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS tombstones(kind TEXT NOT NULL,id TEXT NOT NULL,conversation_id TEXT,stamp INTEGER NOT NULL,PRIMARY KEY(kind,id));
 CREATE INDEX IF NOT EXISTS tombstones_conversation ON tombstones(conversation_id,kind);
 CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY NOT NULL,conversation_id TEXT NOT NULL,created_at INTEGER NOT NULL,state TEXT NOT NULL,next_attempt_at INTEGER NOT NULL DEFAULT 0,body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS outbox_due ON outbox(state,next_attempt_at,created_at);
 CREATE TABLE IF NOT EXISTS outgoing_receipts(id TEXT PRIMARY KEY NOT NULL,message_id TEXT NOT NULL,acked_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY NOT NULL,conversation_id TEXT,message_id TEXT,kind TEXT NOT NULL,uri TEXT NOT NULL,bytes INTEGER NOT NULL,digest TEXT NOT NULL,duration_ms INTEGER,protected INTEGER NOT NULL DEFAULT 0,last_used_at INTEGER NOT NULL,source TEXT);
 CREATE INDEX IF NOT EXISTS media_lru ON media(protected,last_used_at);
 CREATE INDEX IF NOT EXISTS media_conversation ON media(conversation_id,kind);
 CREATE TABLE IF NOT EXISTS restore_index(id TEXT PRIMARY KEY NOT NULL);
 CREATE TABLE IF NOT EXISTS media_refs(media_id TEXT NOT NULL,message_id TEXT NOT NULL,PRIMARY KEY(media_id,message_id));
 CREATE TABLE IF NOT EXISTS downloads(id TEXT PRIMARY KEY NOT NULL,state TEXT NOT NULL,received INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,error TEXT);
`,
  /*
   * v2 — structured synchronization cursors and the indexes the local-first
   * reads actually use. Additive only: every statement is IF NOT EXISTS, so a
   * v1 database migrates in place and no local row is rewritten or lost.
   *
   * `sync_cursors` replaces the ad-hoc `sync_state` keys (`recent60:{id}`,
   * `revalidate-after`) for per-conversation progress: scope+key identify what
   * was synced, cursor_id/cursor_at are the SERVER row the cursor has reached
   * (never a client clock), and reached_start records whether a full fetch
   * proved the local transcript begins at the conversation's first message.
   * Cursors only ever move forward (see repository.advanceSyncCursor).
   */
  `
 CREATE TABLE IF NOT EXISTS sync_cursors(scope TEXT NOT NULL,key TEXT NOT NULL,cursor_id TEXT,cursor_at TEXT,reached_start INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,PRIMARY KEY(scope,key));
 CREATE INDEX IF NOT EXISTS profiles_updated ON profiles(updated_at DESC);
 CREATE INDEX IF NOT EXISTS conversations_peer ON conversations(peer_id);
 CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender_id);
 CREATE INDEX IF NOT EXISTS outbox_conversation ON outbox(conversation_id,state,created_at);
 CREATE INDEX IF NOT EXISTS reactions_message ON reactions(message_id,user_id);
`,
];
