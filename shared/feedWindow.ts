/** Retain a small root-post window while cursors continue through a large feed.
 * A reply can never become a root through a publish event, cache or page merge. */
export function appendRootWindow<T extends {id:string;parent_post_id?:string|null}>(current:T[], incoming:T[], options:{reset?:boolean;prepend?:boolean;limit?:number}={}) {
 const base=options.reset?[]:current.filter(row=>!row.parent_post_id);
 const seen=new Set(base.map(row=>row.id));
 const added:T[]=[];
 for(const row of incoming) if(!row.parent_post_id&&!seen.has(row.id)){seen.add(row.id);added.push(row);}
 const all=options.prepend?[...added,...base]:[...base,...added];
 const limit=Math.max(1,options.limit??1000);
 return {added,rows:all.length<=limit?all:options.prepend||options.reset?all.slice(0,limit):all.slice(-limit)};
}
/** Keep nested replies only while their actual root remains in the window. */
export function retainRootContexts<T extends {id:string;parent_post_id?:string|null}>(all:T[], roots:T[]) {
 const byId=new Map(all.map(row=>[row.id,row])), retained=new Set(roots.map(row=>row.id));
 const rootFor=new Map<string,string|null>();
 const findRoot=(row:T)=>{
  const path:string[]=[],seen=new Set<string>();let current:T|undefined=row,root:string|null=null;
  while(current&&!seen.has(current.id)){
   if(rootFor.has(current.id)){root=rootFor.get(current.id)!;break;}
   seen.add(current.id);path.push(current.id);
   if(!current.parent_post_id){root=current.id;break;}
   current=byId.get(current.parent_post_id);
  }
  for(const id of path)rootFor.set(id,root);return root;
 };
 return [...roots,...all.filter(row=>row.parent_post_id&&retained.has(findRoot(row)??''))];
}
