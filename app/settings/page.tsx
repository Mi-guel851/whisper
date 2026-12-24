"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Search, X, ChevronRight, Palette, Languages, KeyRound, History, Shield, LifeBuoy, MessageSquare, FileText, Newspaper, type LucideIcon } from "lucide-react";
import BackButton from "@/components/BackButton";
import GlassPanel from "@/components/GlassPanel";
import Modal from "@/components/Modal";
import LogoutButton from "@/components/LogoutButton";
import LanguageRegionSettings from "@/components/LanguageRegionSettings";
import NotificationSettingsCard from "@/components/NotificationSettingsCard";
import HapticsSettingRow from "@/components/HapticsSettingRow";
import AnimatedEmojisSettingRow from "@/components/AnimatedEmojisSettingRow";
import FindAMatchSettingRow from "@/components/FindAMatchSettingRow";
import PublicLinkIdentitySettingRow from "@/components/PublicLinkIdentitySettingRow";
import VerifiedOnlyDMsSettingRow from "@/components/VerifiedOnlyDMsSettingRow";
import ChatAutoDeleteSettingRow from "@/components/ChatAutoDeleteSettingRow";
import { settingsSectionMatch } from "@/shared/settingsSearch";
function LinkRow({href,label,icon:Icon}:{href:string;label:string;icon:LucideIcon}) {
 return <Link href={href} className="flex items-center gap-3 py-3.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{background:'var(--fill-1)',color:'var(--theme-accent-purple)'}}><Icon size={18}/></span><span className="flex-1 text-sm font-semibold">{label}</span><ChevronRight size={16} className="theme-text-subtle"/></Link>;
}
export default function SettingsPage(){
 const [search,setSearch]=useState(''),[languageOpen,setLanguageOpen]=useState(false);
 const groups:{title:string;keywords?:string;content:ReactNode}[]=[
  {title:'Appearance',content:<LinkRow href="/appearance" label="Appearance" icon={Palette}/>},
  {title:'Notifications',keywords:'previews lock screen privacy',content:<><NotificationSettingsCard/><Link href="/notifications" className="block py-3 text-sm font-semibold" style={{color:'var(--theme-accent-purple)'}}>View recent alerts</Link></>},
  {title:'Chats',keywords:'24 hours disappear auto delete expiring snapchat',content:<><ChatAutoDeleteSettingRow/><AnimatedEmojisSettingRow/><VerifiedOnlyDMsSettingRow/></>},
  {title:'Feel',content:<HapticsSettingRow/>},
  {title:'Discoverability',content:<FindAMatchSettingRow/>},
  {title:'Public identity',content:<PublicLinkIdentitySettingRow/>},
  {title:'Language & region',content:<button type="button" onClick={()=>setLanguageOpen(true)} className="flex w-full items-center gap-3 py-3.5 text-left"><Languages size={20} style={{color:'var(--theme-accent-purple)'}}/><span className="flex-1"><span className="block text-sm font-semibold">Language & region</span><span className="text-xs theme-text-muted">Automatic by default · optional overrides</span></span><ChevronRight size={16}/></button>},
  {title:'Account',content:<><LinkRow href="/change-password" label="Change password" icon={KeyRound}/><LinkRow href="/activity-log" label="Activity log" icon={History}/><LinkRow href="/blocklist" label="Blocked accounts" icon={Shield}/></>},
  {title:'Help & legal',content:<><LinkRow href="/feedback" label="Feedback" icon={MessageSquare}/><LinkRow href="/contact-support" label="Contact support" icon={LifeBuoy}/><LinkRow href="/community-guidelines" label="Community guidelines" icon={FileText}/><LinkRow href="/privacy" label="Privacy policy" icon={Shield}/><LinkRow href="/terms" label="Terms of service" icon={FileText}/></>},
  {title:'About',content:<LinkRow href="/credits" label="Artwork credits" icon={Newspaper}/>},
 ];
 const visible=groups.filter(group=>settingsSectionMatch(search,group.title,group.keywords));
 return <main className="min-h-screen theme-bg-gradient px-4 py-12 pb-28" style={{color:'var(--theme-text)'}}><div className="mx-auto max-w-3xl"><BackButton/><h1 className="page-title mb-5">Settings</h1>
  <div className="mb-6 flex min-h-12 items-center gap-3 rounded-2xl px-4" style={{background:'var(--theme-surface-solid)',boxShadow:'var(--elev-1)'}}><Search size={19} className="theme-text-muted"/><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search settings" aria-label="Search settings" className="min-w-0 flex-1 bg-transparent py-3 outline-none"/>{search&&<button type="button" onClick={()=>setSearch('')} aria-label="Clear settings search"><X size={18}/></button>}</div>
  {visible.length===0?<p role="status" className="py-8 text-center theme-text-muted">No settings found. Try “privacy”, “theme” or “notifications”.</p>:<div className="space-y-4">{visible.map(group=><GlassPanel key={group.title} strong className="rounded-3xl p-5"><h2 className="mb-1 text-xs font-bold uppercase tracking-wide theme-text-muted">{group.title}</h2>{group.content}</GlassPanel>)}</div>}
  {(!search||settingsSectionMatch(search,'Account'))&&<div className="mt-5"><LogoutButton/></div>}
 </div><Modal open={languageOpen} onClose={()=>setLanguageOpen(false)} title="Language & region" description="Choose how you read and discover Whispers."><LanguageRegionSettings/></Modal></main>;
}

