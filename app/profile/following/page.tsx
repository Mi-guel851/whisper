"use client";

import FollowListPage from "@/components/profile/FollowListPage";

/** Who you follow. The stats row's Following column lands here. */
export default function MyFollowingPage() {
  return <FollowListPage mode="self" kind="following" />;
}
