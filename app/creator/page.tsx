import { redirect } from "next/navigation";

/** The Creator Console is retired. The official account is an ordinary
 * profile, so legacy links land on that profile. */
export default function CreatorPage() {
  redirect("/u/whisper");
}
