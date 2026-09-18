import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import WhisperWebApp from "@/components/webapp/WhisperWebApp";
import "@/components/webapp/whisper-webapp.css";

export const metadata: Metadata = {
  title: "Whisper App",
  description:
    "Your anonymous inbox — home, discover, whispers and coins in one place.",
};

/* The site navbar is rendered exactly as-is; all of the web-app experience
   lives in <WhisperWebApp />, the content area below it. */
export default function WhisperAppPage() {
  return (
    <main className="wwa-page">
      <Navbar />
      <WhisperWebApp />
    </main>
  );
}
