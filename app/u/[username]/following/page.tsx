"use client";

import { useParams } from "next/navigation";
import FollowListPage from "@/components/profile/FollowListPage";

/** Who this user follows, from their public profile's stats row. */
export default function UserFollowingPage() {
  const params = useParams();
  const username = (params.username as string) ?? "";

  return <FollowListPage mode="target" targetUsername={username} kind="following" />;
}
