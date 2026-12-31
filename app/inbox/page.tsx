import { redirect } from "next/navigation";

/** Legacy Inbox route: Inbox is a segment of the Whispers page now. */
export default function InboxPage() {
  redirect("/notifications?tab=inbox");
}
