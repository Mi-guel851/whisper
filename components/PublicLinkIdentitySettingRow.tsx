"use client";
import { Globe } from "lucide-react";
export default function PublicLinkIdentitySettingRow() {
  return <div className="flex items-center gap-3 px-1 py-3.5">
    <Globe size={18} aria-hidden />
    <p className="text-sm">Your shared message link shows your registered username and picture. It does not show your profile, presence, posts, friends or activity.</p>
  </div>;
}
