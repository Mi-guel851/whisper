/** Counts move on the tap; a late read cannot erase an in-flight reply. */
export function createReplyCountLedger(now:()=>number=Date.now) {
 const counts=new Map<string,number>(),pending=new Map<string,string>(),seen=new Set<string>(),floors=new Map<string,number>();
 const pendingParents=new Map<string,number>();
 function finish(key:string){const parent=pending.get(key);if(!parent)return false;pending.delete(key);const n=(pendingParents.get(parent)??1)-1;if(n)pendingParents.set(parent,n);else pendingParents.delete(parent);return true;}
 function trim(){
  while(counts.size>2000){const key=counts.keys().next().value!;counts.delete(key);floors.delete(key);}
  while(seen.size>2000)seen.delete(seen.values().next().value!);
  while(pending.size>2000)finish(pending.keys().next().value!);
 }
 function seed(rows:Array<{id:string;reply_count?:number|null}>){
  const result:Record<string,number>={};
  for(const row of rows){
   const incoming=Math.max(0,Number(row.reply_count??0));
   const awaiting=pendingParents.has(row.id);
   const next=awaiting||(floors.get(row.id)??0)>now()?Math.max(incoming,counts.get(row.id)??0):incoming;
   counts.set(row.id,next);result[row.id]=next;
  }
  trim();return result;
 }
 function event(input:{kind:string;tempId?:string;post:{id:string;parent_post_id?:string|null}}){
  const parent=input.post.parent_post_id;if(!parent)return null;
  const key=input.tempId??input.post.id;let delta=0;
  if(input.kind==='optimistic'){
   if(!pending.has(key)&&!seen.has(key)){pending.set(key,parent);pendingParents.set(parent,(pendingParents.get(parent)??0)+1);delta=1;}
  }else if(input.kind==='failed'){
   if(finish(key))delta=-1;
  }else {
   const optimistic=finish(key);
   if(!optimistic&&!seen.has(input.post.id))delta=1;
   seen.add(input.post.id);
  }
  const next=Math.max(0,(counts.get(parent)??0)+delta);
  counts.set(parent,next);floors.set(parent,now()+5000);trim();
  return {id:parent,count:next};
 }
 return {seed,event};
}
