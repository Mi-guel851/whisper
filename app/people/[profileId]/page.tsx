import type { Metadata } from "next";
import ClientPage from "./ClientPage";
export const metadata: Metadata = { title: "Whisper profile", robots: { index: false, follow: false } };
export default function Page() { return <ClientPage />; }
