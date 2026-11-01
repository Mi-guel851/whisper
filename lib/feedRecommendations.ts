import { supabase } from '@/lib/supabase/client';
import { fetchFeedPage, withFeedAuthorIdentity, type FeedQuery } from '@/lib/feedApi';
import { withRequestDeadline } from '@/lib/requestDeadline';
export type RecommendationCursor = { sessionId: string; cursor: number };
export async function fetchRecommendedFeedPage(cursor: RecommendationCursor | null, offset: number, limit: number) {
 const fallback = async () => ({ ...await withRequestDeadline(fetchFeedPage({sort:'for_you',topic:null,search:''} as FeedQuery,offset,limit),8000), recommendation:null });
 if (!cursor && offset > 0) return fallback();
 try {
  return await withRequestDeadline((async () => {
   const { data, error } = await supabase.rpc('feed_recommendation_page', { p_session:cursor?.sessionId ?? null,p_cursor:cursor?.cursor ?? 0,p_limit:limit });
   if(error) throw error;
   if(!data || typeof data.session_id!=='string' || !data.session_id || !Array.isArray(data.rows) || data.rows.length > Math.min(limit,40) || !Number.isSafeInteger(data.cursor) || data.cursor<0 || typeof data.has_more!=='boolean' || (cursor && cursor.sessionId===data.session_id && data.rows.length>0 && data.cursor<=cursor.cursor)) throw new Error('Invalid recommended page');
   return {mode:'rpc' as const,rows:await withFeedAuthorIdentity(data.rows),hasMore:data.has_more,recommendation:{sessionId:data.session_id,cursor:data.cursor} as RecommendationCursor | null};
  })(), 5000);
 } catch {
  // A missing/expired ranking session or transient failure must still show posts.
  return fallback();
 }
}
