export const DM_EDIT_WINDOW_MS = 15 * 60 * 1000;
export function canEditDM(message: {id?:string;sender_id:string;created_at:string;content:string|null;is_view_once?:boolean|null;image_path?:string|null;image_viewed_at?:string|null;audio_path?:string|null;audio_viewed_at?:string|null;media_url?:string|null;media_kind?:string|null}, owner: string | null, now=Date.now()) {
 const age=now-Date.parse(message.created_at);
 return Boolean((!message.id || !/^(pending-|sending-|local-)/.test(message.id)) && owner && message.sender_id===owner && message.content && age>=0 && age<DM_EDIT_WINDOW_MS && !message.is_view_once && !message.image_path && !message.image_viewed_at && !message.audio_path && !message.audio_viewed_at && !message.media_url && !message.media_kind);
}
