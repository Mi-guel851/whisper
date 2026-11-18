import Link from "next/link";
export default function CreditsPage() {
  return <main className="mx-auto min-h-screen max-w-2xl px-6 py-12" style={{ color: "var(--theme-text)", background: "var(--theme-bg)" }}>
    <Link href="/settings">Back to settings</Link>
    <h1 className="my-6 text-2xl font-bold">Artwork credits</h1>
    <h2 className="mb-3 text-lg font-semibold">Noto Animated Emoji — Google</h2>
    <p>Animated emoji artwork by Google, licensed under <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">Creative Commons Attribution 4.0 International (CC BY 4.0)</a>.</p>
    <p className="mt-4"><a className="underline" href="https://googlefonts.github.io/noto-emoji-animation/">Original project</a> · <a className="underline" href="https://github.com/quarrel/noto-emoji-dotlottie">Source mirror</a></p>
    <p className="mt-4">Whisper uses a curated subset with minified JSON. The animation artwork is unchanged. No endorsement is implied.</p>
  </main>;
}
