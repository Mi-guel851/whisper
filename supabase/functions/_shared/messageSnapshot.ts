/** A bounded unread preview plus the total, scoped to both conversation members.
 * The caller must only attach message text for a device whose preview mode is Full. */
export async function unreadMessageSnapshot(db: any, userId: string, conversationId: string, senderId: string) {
 const {data:conversation,error}=await db.from('conversations').select('user_a,user_b').eq('id',conversationId).maybeSingle();
 if(error||!conversation||!([conversation.user_a,conversation.user_b].includes(userId)&&[conversation.user_a,conversation.user_b].includes(senderId))||userId===senderId)return null;
 const result=await db.from('direct_messages').select('id,content,created_at,image_path,audio_path',{count:'exact'})
  .eq('conversation_id',conversationId).eq('sender_id',senderId).is('read_at',null).order('created_at',{ascending:false}).limit(5);
 if(result.error)return null;
 return {count:result.count??result.data?.length??0,messages:(result.data??[]).reverse().map((row:any)=>({id:row.id,text:String(row.image_path?'Photo':row.audio_path?'Voice message':row.content||'New message').slice(0,120),timestamp_ms:Date.parse(row.created_at)}))};
}
