import { mergePrivateMessage } from "./localFirst/messageMerge";
import { rememberCallEntries, rememberConversation, rememberTranscript } from "./transcriptMemory";
import type { CallEntryInfo } from "./calls/callFormat";
import type { SQLiteDatabase } from 'expo-sqlite';
import type { DirectMessage } from './types';
import { createMessageStore, messageTime, normalizeCachedTranscript } from './messageStoreCore';
import { withAccountDb, notifyLocal } from './localFirst/database';
import { localAccount, validOwner } from './localFirst/account';
const stores = new WeakMap<SQLiteDatabase, ReturnType<typeof createMessageStore>>();
type Store = ReturnType<typeof createMessageStore>;
async function run<T>(owner:string|null,task:(store:Store,db:SQLiteDatabase)=>Promise<T>,fallback:T):Promise<T>{
 if(!validOwner(owner))return fallback;
 try{return await withAccountDb(owner,async db=>{let store=stores.get(db);if(!store){store=createMessageStore(async()=>db,message=>console.warn(message));stores.set(db,store)}const result=await task(store,db);return result;})}catch{
  // Account switches intentionally invalidate work. Other storage failures
  // should be observable, without logging message bodies or database keys.
  if (localAccount() === owner) console.warn("[messageStore] Local operation failed; cached history has not been cleared.");
  return fallback;
 }
}
async function allowed(db:SQLiteDatabase,id:string){return !!await db.getFirstAsync('SELECT id FROM conversations WHERE id=? AND revoked=0',[id])}
async function saveTranscriptInDb(store:Store,db:SQLiteDatabase,id:string,rows:readonly DirectMessage[]){if(await allowed(db,id)) {
 const dead = new Set((await db.getAllAsync<{id:string}>("SELECT id FROM tombstones WHERE kind='message' AND conversation_id=?",[id])).map(r=>r.id));
 const alive=rows.filter(row=>!dead.has(row.id));
 for(let i=0;i<alive.length;i+=40){const batch=alive.slice(i,i+40);const old=await db.getAllAsync<{id:string;body:string}>(`SELECT id,body FROM messages WHERE conversation_id=? AND id IN (${batch.map(()=>"?").join(',')})`,[id,...batch.map(row=>row.id)]);const byId=new Map(old.flatMap(row=>{try{return [[row.id,JSON.parse(row.body)] as const]}catch{return[]}}));await store.saveTranscript(id,batch.map(row=>mergePrivateMessage(byId.get(row.id),row)));}
 const latest=await db.getFirstAsync<{body:string}>("SELECT body FROM messages WHERE conversation_id=? ORDER BY sent_at DESC,id DESC LIMIT 1",[id]);const metadata=await db.getFirstAsync<{body:string}>("SELECT body FROM conversations WHERE id=?",[id]);
 if(latest&&metadata){const message=JSON.parse(latest.body),conversation=JSON.parse(metadata.body);if(Date.parse(message.created_at)>=(Date.parse(conversation.last_message_at??'')||0))await db.runAsync("UPDATE conversations SET stamp=?,body=? WHERE id=?",[message.created_at,JSON.stringify({...conversation,last_message_at:message.created_at,last_message_sender_id:message.sender_id}),id]);}
}}
export const saveTranscript=async(owner:string|null,id:string,rows:readonly DirectMessage[])=>{if(!rows.length)return;await run(owner,(store,db)=>saveTranscriptInDb(store,db,id,rows),undefined);if(owner)notifyLocal(owner,{kind:'inbox',conversationIds:[id]})};
/**
 * Batched transcript saves (phase 4): one slot on the serial SQLite queue
 * and one scoped notification for the whole batch. The sync pass used to
 * await up to 100 sequential per-conversation saves — each queueing ahead
 * of a chat-open read and each notifying every subscriber — so opening a
 * chat during sync waited behind the entire inbox's previews.
 */
export const saveTranscriptsBatch=async(owner:string|null,entries:readonly {id:string;rows:readonly DirectMessage[]}[])=>{
 const work=entries.filter(entry=>entry.rows.length);
 if(!work.length)return;
 await run(owner,async(store,db)=>{for(const entry of work)await saveTranscriptInDb(store,db,entry.id,entry.rows);},undefined);
 if(owner)notifyLocal(owner,{kind:'inbox',conversationIds:work.map(entry=>entry.id)});
};
async function legacyPage(owner:string,conversationId:string,limit:number,before?:{created_at:string;id:string}):Promise<DirectMessage[]>{
 const SQLite=require("expo-sqlite") as typeof import("expo-sqlite");
 const old=await SQLite.openDatabaseAsync(`whisper-chat-${owner}.db`);
 try{
  const exists=await old.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='messages'");if(!exists)return [];
  // Apply the precise cursor before LIMIT. The legacy millisecond column can
  // contain many microsecond-distinct rows in one bucket; filtering after a
  // limited read repeatedly returned the same newer rows and hid older ones.
  const rows=await old.getAllAsync<{body:string}>(`SELECT body FROM messages WHERE conversation_id=? ${before?"AND sent_at <= ? AND (json_extract(body,'$.created_at') < ? OR (json_extract(body,'$.created_at') = ? AND id < ?))":""} ORDER BY json_extract(body,'$.created_at') DESC,id DESC LIMIT ?`,before?[conversationId,Date.parse(before.created_at),before.created_at,before.created_at,before.id,limit]:[conversationId,limit]);
  const values=normalizeCachedTranscript(rows.flatMap(row=>{try{return [JSON.parse(row.body)]}catch{return[]}}),conversationId);
  return (before?values.filter(row=>messageTime(row.created_at)<messageTime(before.created_at)||(messageTime(row.created_at)===messageTime(before.created_at)&&row.id<before.id)):values).slice(-limit);
 }finally{await old.closeAsync()}
}
export const loadTranscript=(owner:string|null,id:string,limit=120)=>run(owner,async(store,db)=>{
 if(!await allowed(db,id))return null;
 // Modern SQLite rows are already the primary store. Do not open an obsolete
 // database on every conversation's first read; older legacy pages remain
 // available through loadTranscriptBefore when the reader scrolls back.
 const cached = await store.loadTranscript(id,limit);
 const count = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 120;
 if (cached && cached.length >= count) return cached;
 const imported=await db.getFirstAsync('SELECT value FROM sync_state WHERE key=?',[`legacy:recent:${id}`]);
 if (imported) return cached;
 if(!imported){const rows=await legacyPage(owner!,id,limit).catch(()=>[]);const dead=new Set((await db.getAllAsync<{id:string}>("SELECT id FROM tombstones WHERE kind='message'",[])).map(r=>r.id));await store.saveTranscript(id,rows.filter(r=>!dead.has(r.id)));await db.runAsync('INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)',[`legacy:recent:${id}`,'true']);}
 return store.loadTranscript(id,limit);
},null);
/**
 * Starts the exact reads a chat screen will make, before its route mounts.
 *
 * The inbox already has the conversation row in memory, but the thread still
 * had to open SQLCipher and read its latest page after the push. Warming those
 * pages on press makes the header and the last messages paint in the same
 * interaction instead of a frame or two later.
 */
/* Single-flight per (owner,id): press-in + tap + idle prewarm used to queue
   duplicate 120-row reads on the serial DB queue ahead of the conversation's
   own hydration — the tap felt stuck behind its own warm-up. */
const prewarmInFlight=new Map<string,Promise<void>>();
export const prewarmConversation=(owner:string|null,id:string):Promise<void>=>{
 const key=`${owner??""}:${id}`;
 const existing=prewarmInFlight.get(key);
 if(existing)return existing;
 const task=prewarmConversationOnce(owner,id).finally(()=>{if(prewarmInFlight.get(key)===task)prewarmInFlight.delete(key)});
 prewarmInFlight.set(key,task);
 return task;
};
const prewarmConversationOnce=(owner:string|null,id:string)=>run(owner,async(_store,db)=>{
 if(!await allowed(db,id))return;
 const conversation=await db.getFirstAsync<{body:string}>('SELECT body FROM conversations WHERE id=? AND revoked=0',[id]);
 const rows=await db.getAllAsync<{body:string}>('SELECT body FROM messages WHERE conversation_id=? ORDER BY sent_at DESC,id DESC LIMIT 120',[id]);
 /* Warm the RAM snapshot as well as SQLite's page cache: the chat screen reads
    it synchronously on its first render, so the thread paints real messages in
    the same interaction that opened it instead of after the first disk read. */
 if(conversation){try{rememberConversation(owner,id,JSON.parse(conversation.body))}catch{}}
 const normalized=normalizeCachedTranscript(rows.flatMap(row=>{try{return[JSON.parse(row.body)]}catch{return[]}}),id);
 if(normalized.length)rememberTranscript(owner,id,normalized);
 /* Read the cached call page from THIS connection: getLocalValue() would queue
    a second withAccountDb task behind the one we are inside, and the queue is
    serial — that is a deadlock, not a cache miss. */
 const callRow=await db.getFirstAsync<{value:string}>('SELECT value FROM sync_state WHERE key=?',[`call-logs:${id}`]).catch(()=>null);
 let calls:CallEntryInfo[]=[];try{calls=callRow?JSON.parse(callRow.value):[]}catch{calls=[]}
 if(Array.isArray(calls)&&calls.length)rememberCallEntries(owner,id,calls);
},undefined);

export const loadTranscriptBefore=(owner:string|null,...args:Parameters<Store['loadTranscriptBefore']>)=>run(owner,async(store,db)=>{
 if(!await allowed(db,args[0]))return [];
 const rows=await store.loadTranscriptBefore(...args);if(rows.length>=(args[2]??60))return rows;
 const legacy=await legacyPage(owner!,args[0],args[2]??60,args[1]).catch(()=>[]);const dead=new Set((await db.getAllAsync<{id:string}>("SELECT id FROM tombstones WHERE kind='message'",[])).map(r=>r.id));await store.saveTranscript(args[0],legacy.filter(r=>!dead.has(r.id)));return store.loadTranscriptBefore(...args);
},[]);
export const removeTranscriptMessages=(owner:string|null,...args:Parameters<Store['removeTranscriptMessages']>)=>run(owner,store=>store.removeTranscriptMessages(...args),undefined);
/**
 * Deletes cached rows that a server page proved gone — and only those.
 *
 * THE BOUND THAT IS EASY TO FORGET (fixed here)
 *
 * The page came back, the local rows it covered were compared against it, and
 * every row in that range that the server did not return is a deletion. But
 * "that range" has two ends. Without an upper bound, a message that arrived by
 * Realtime *after* the page was requested is newer than the page's oldest row
 * and is not in `keepIds` — so it was deleted and tombstoned as if the server
 * had omitted it. The local database is the source of truth for what is on
 * screen, and a message the person has already been shown must never be
 * removed by a snapshot that predates it: the next sync would bring it back,
 * which is precisely the "my newest message vanished and came back" flicker.
 *
 * `newest` is the last row the page actually contained; rows at or below it are
 * inside the audited range, rows above it are arrivals and are left alone.
 */
export const reconcileCachedRange=(owner:string|null,...args:Parameters<Store['reconcileCachedRange']>)=>run(owner,async(_store,db)=>{
 const [conversationId,range]=args;if(!range.reachedStart&&!range.oldest)return;
 const boundary=range.oldest?messageTime(range.oldest.created_at):0;
 if(!range.reachedStart&&!Number.isFinite(boundary))return;
 const top=range.newest?messageTime(range.newest.created_at):null;
 const upper=Number.isFinite(top as number)?top:null;
 await db.withTransactionAsync(async()=>{
  await db.execAsync("CREATE TEMP TABLE IF NOT EXISTS offline_keep(id TEXT PRIMARY KEY NOT NULL); DELETE FROM offline_keep;");
  for(let i=0;i<range.keepIds.length;i+=40){const batch=range.keepIds.slice(i,i+40);if(batch.length)await db.runAsync(`INSERT OR IGNORE INTO offline_keep(id) VALUES ${batch.map(()=>"(?)").join(',')}`,[...batch]);}
  const params:(string|number)[]=[conversationId];
  let where="conversation_id=?";
  if(!range.reachedStart){where+=" AND (sent_at>? OR (sent_at=? AND id>=?))";params.push(boundary,boundary,range.oldest!.id);}
  if(upper!==null){where+=" AND (sent_at<? OR (sent_at=? AND id<=?))";params.push(upper,upper,range.newest!.id);}
  where+=" AND NOT EXISTS(SELECT 1 FROM offline_keep k WHERE k.id=messages.id)";
  await db.runAsync(`INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) SELECT 'message',id,conversation_id,? FROM messages WHERE ${where}`,[Date.now(),...params]);
  await db.runAsync(`DELETE FROM messages WHERE ${where}`,params);
 });
},undefined);

export const clearTranscript=(owner:string|null,id?:string)=>run(owner,store=>store.clearTranscript(id),undefined);

/** Bounded bidirectional windows restore a reader's position without loading a transcript. */
export const loadTranscriptAround=(owner:string|null,id:string,anchorId:string,limit=120)=>run(owner,async(_store,db)=>{
 if(!await allowed(db,id))return [];
 const anchor=await db.getFirstAsync<{sent_at:number}>("SELECT sent_at FROM messages WHERE conversation_id=? AND id=?",[id,anchorId]);if(!anchor)return [];
 const half=Math.max(1,Math.min(120,Math.floor(limit/2)));
 const older=await db.getAllAsync<{body:string}>("SELECT body FROM messages WHERE conversation_id=? AND (sent_at<? OR (sent_at=? AND id<=?)) ORDER BY sent_at DESC,id DESC LIMIT ?",[id,anchor.sent_at,anchor.sent_at,anchorId,half]);
 const newer=await db.getAllAsync<{body:string}>("SELECT body FROM messages WHERE conversation_id=? AND (sent_at>? OR (sent_at=? AND id>?)) ORDER BY sent_at ASC,id ASC LIMIT ?",[id,anchor.sent_at,anchor.sent_at,anchorId,half]);
 return normalizeCachedTranscript([...older,...newer].flatMap(row=>{try{return[JSON.parse(row.body)]}catch{return[]}}),id);
},[]);
export const loadTranscriptAfter=(owner:string|null,id:string,after:{created_at:string;id:string},limit=60)=>run(owner,async(_store,db)=>{
 if(!await allowed(db,id))return [];
 const stamp=messageTime(after.created_at);const rows=await db.getAllAsync<{body:string}>("SELECT body FROM messages WHERE conversation_id=? AND (sent_at>? OR (sent_at=? AND id>?)) ORDER BY sent_at ASC,id ASC LIMIT ?",[id,stamp,stamp,after.id,Math.max(1,Math.min(120,limit))]);
 return normalizeCachedTranscript(rows.flatMap(row=>{try{return[JSON.parse(row.body)]}catch{return[]}}),id);
},[]);

export const readStoredMessages=(owner:string|null,id:string,ids:readonly string[])=>run(owner,async(_store,db)=>{
 if(!await allowed(db,id))return [];
 const rows:DirectMessage[]=[];for(let i=0;i<ids.length;i+=40){const batch=ids.slice(i,i+40);if(!batch.length)continue;const saved=await db.getAllAsync<{body:string}>(`SELECT body FROM messages WHERE conversation_id=? AND id IN (${batch.map(()=>"?").join(',')})`,[id,...batch]);rows.push(...normalizeCachedTranscript(saved.flatMap(row=>{try{return[JSON.parse(row.body)]}catch{return[]}}),id));}return normalizeCachedTranscript(rows,id);
},[]);
