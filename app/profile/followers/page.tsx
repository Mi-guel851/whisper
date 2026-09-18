import { redirect } from "next/navigation";

export default function LegacyFriendsRoute() {
  redirect("/friends?tab=friends");
}
