/** Device-local settings search. No query or account text is sent to a server. */
const normalize=(value:string)=>value.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function settingsMatch(query:string,...text:(string|null|undefined)[]){const terms=normalize(query).split(/\s+/).filter(Boolean),haystack=normalize(text.filter(Boolean).join(' '));return terms.every(term=>haystack.includes(term));}
export const SETTINGS_SEARCH_INDEX:Record<string,string>={
 Appearance:'theme dark mono black white colours colors display',
 'Privacy & security':'privacy security biometric unlock face id touch id fingerprint app lock passcode pin pattern password screen lock',
 Notifications:'alerts push messages whispers likes reposts quotes mentions verification friends requests calls ringing notification sounds mute',
 'Message previews':'notifications privacy sender name message text lock screen hidden preview sounds calls channels android system',
 'Conversation notifications':'android bubbles floating chat notification popup',
 'Language & region':'translation translate languages automatic device country feed region AI replies reading',
 Discoverability:'privacy appear find match discover friends',
 'Public identity':'privacy public username name photo profile identity anonymous link',
 Feel:'haptics vibration touch feedback',
 Chats:'animated emojis emoji animation motion verified only direct messages inbox chat privacy 24 hours disappear auto delete expiring snapchat',
 Account:'password security change password activity log login sessions blocked accounts blocklist username whisper link sign out logout',
 'Help & legal':'help feedback support contact community guidelines rules privacy policy terms service',
 About:'version build bundle updates credits artwork website discover whisper',
};
export function settingsSectionMatch(query:string,title:string,...extra:(string|null|undefined)[]){return settingsMatch(query,title,SETTINGS_SEARCH_INDEX[title],...extra);}
