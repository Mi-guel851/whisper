"use client";
import { useState } from "react";
import Modal from "@/components/Modal";
import Button from "@/components/Button";
import FeedPoll from "@/components/feed/FeedPoll";
export default function Preview() {
 const [open,setOpen]=useState(false),[liked,setLiked]=useState(false),[choice,setChoice]=useState<number|null>(null);
 return <main style={{padding:32,background:'#12121c',color:'white',minHeight:'100dvh'}}>
  <h1>Whisper motion verification</h1>
  <Button onClick={()=>setOpen(true)}>Open popup</Button>
  <button id="like" aria-label={liked?'Unlike':'Like'} aria-pressed={liked} onClick={()=>setLiked(!liked)}><svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 20 2 9a5 5 0 0 1 10-4 5 5 0 0 1 10 4Z" fill={liked?'#38bdf8':'none'} stroke="#38bdf8"/></svg>Like</button>
  <button id="disabled" disabled>Disabled</button>
  <label>Message<div className="auth-input-wrap"><input id="entry" placeholder="Message"/></div></label>
  <FeedPoll options={['Cyan','Purple']} counts={choice===null?[1,2]:[2,2]} choice={choice} pending={false} onVote={setChoice} reducedMotion={false}/>
  <Modal open={open} onClose={()=>setOpen(false)} title="A spring popup"><p style={{padding:24}}>Original focus, Escape and backdrop behavior.</p></Modal>
 </main>;
}
