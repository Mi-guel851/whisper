import type { Metadata } from "next";
import ClientPage from "./ClientPage";
export const metadata: Metadata = { title: "Whisper profile", robots: { index: false, follow: false } };
/* The server output is a generic shell — profile/relation/block state all
   load client-side, account-keyed. On-demand ISR caches the shell per id
   instead of SSR on every request; it carries no profile data. */
export const revalidate = 3600;
export function generateStaticParams() { return []; }
export default function Page() { return <ClientPage />; }
