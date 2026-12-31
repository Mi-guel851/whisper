import { redirect } from "next/navigation";

/** Legacy alias: the official account is an ordinary profile. */
export default function OfficialPage() {
  redirect("/u/whisper");
}
