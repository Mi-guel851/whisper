type RpcResult = {data:unknown;error:{code?:string;message?:string}|null};
/** Compatible rollout and one bounded renewal after preferences expire a session. */
export async function localeFeedPage<T extends RpcResult>(run:(name:string,args:Record<string,unknown>)=>PromiseLike<T>,params:Record<string,unknown>,languages:string[]):Promise<T>{
 let name='feed_recommendation_page_locale';
 let args:Record<string,unknown>={...params,p_languages:languages};
 let result=await run(name,args);
 if(result.error&&(result.error.code==='PGRST202'||result.error.code==='42883')){
  name='feed_recommendation_page';args={...params};result=await run(name,args);
 }
 if(result.error?.code==='22023'&&params.p_session){result=await run(name,{...args,p_session:null,p_cursor:0});}
 return result;
}
