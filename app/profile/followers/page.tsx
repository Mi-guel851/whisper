"use client";

import FollowListPage from "@/components/profile/FollowListPage";

/** Who follows you. The stats row's Followers column lands here. */
export default function MyFollowersPage() {
  return <FollowListPage mode="self" kind="followers" />;
}
