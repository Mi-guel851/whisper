/** Non-overlapping context-menu frames, in window coordinates. */
export type MenuAnchor = { x:number; y:number; width:number; height:number };
export type MessageMenuFrame = { left:number; top:number; width:number; height:number };
export type MessageMenuLayout = { clone:MessageMenuFrame; pill:MessageMenuFrame; card:MessageMenuFrame; cloneScrollable:boolean };
const EDGE=12,GAP=10;
export const PILL_HEIGHT=54;
const clamp=(n:number,min:number,max:number)=>Math.min(Math.max(n,min),max);
/** Reserve disjoint bands before positioning. Actions scroll before they can
 * cover the message. Exceptionally long messages get their own scroll viewport. */
export function calculateMessageMenuLayout({screenWidth,screenHeight,safeTop,safeBottom,anchor,mine,cardContentHeight}:{screenWidth:number;screenHeight:number;safeTop:number;safeBottom:number;anchor:MenuAnchor|null|undefined;mine:boolean;cardContentHeight:number}):MessageMenuLayout|null{
 if(!anchor||![screenWidth,screenHeight,safeTop,safeBottom,anchor.x,anchor.y,anchor.width,anchor.height,cardContentHeight].every(Number.isFinite)||screenWidth<=EDGE*2||anchor.width<=0||anchor.height<=0||cardContentHeight<=0)return null;
 const top=Math.max(0,safeTop)+6,bottom=screenHeight-Math.max(EDGE,safeBottom)-8,available=bottom-top;
 if(available<24)return null;
 const gap=Math.min(GAP,available/20),pillHeight=Math.min(PILL_HEIGHT,available*.2),minimumActions=Math.min(96,available*.28);
 const cloneHeight=Math.min(anchor.height,available-pillHeight-2*gap-minimumActions);
 const cardHeight=Math.min(cardContentHeight,available-pillHeight-2*gap-cloneHeight);
 const total=pillHeight+cloneHeight+cardHeight+2*gap;
 const stackTop=clamp(anchor.y-pillHeight-gap,top,bottom-total);
 const width=Math.min(anchor.width,screenWidth-EDGE*2),left=clamp(anchor.x,EDGE,screenWidth-EDGE-width);
 const align=(w:number)=>clamp(mine?left+width-w:left,EDGE,screenWidth-EDGE-w);
 const pillWidth=Math.min(414,screenWidth-EDGE*2),cardWidth=Math.min(252,screenWidth-EDGE*2);
 const cloneTop=stackTop+pillHeight+gap;
 return {clone:{left,top:cloneTop,width,height:cloneHeight},pill:{left:align(pillWidth),top:stackTop,width:pillWidth,height:pillHeight},card:{left:align(cardWidth),top:cloneTop+cloneHeight+gap,width:cardWidth,height:cardHeight},cloneScrollable:anchor.height>cloneHeight+.5};
}
