# Chat and feed web links

Web and native linkify HTTP, HTTPS and www URLs in DM text/captions, public-feed
bodies/replies, and dashboard feed previews. Visible text and punctuation stay
unchanged. Links are underlined and highlighted; chat links inherit readable
bubble ink so they remain visible on custom bubble colours. Hashtags and search
highlights retain their existing behavior. Link taps do not also open the parent
post/message. Web external tabs use noopener/noreferrer; native uses OS URL
opening. Unsupported schemes, credentials, HTML, and embedded word fragments
are never interpreted as links.

Only the first link in each body gets a Preview link button. There are no
metadata/image requests while mounting or scrolling. Tapping loads an optional
plain card containing the website's title, description and domain. There are no
remote thumbnail requests or scripts. Website/robots/proxy restrictions, non-HTML
resources, offline state, guest sessions, IPv6-only sites or slow responses may
make a preview unavailable; the original link remains usable. Retry is explicit.
View-once DM content does not gain a persistent preview card.

The client permits two preview requests at once and retains up to 64 successful
metadata records for ten minutes. Requests abort on unmount/recycled URL changes;
there is a twelve-second UI timeout even if session lookup is stalled. State is
keyed to the URL so a recycled row cannot display another link's card.

`GET /api/link-preview` requires a validated Supabase bearer session. It has IP
and user rate limits, a six-second network deadline, a 256 KiB HTML limit, no
compression, and at most two redirects. Every hop rejects private/reserved IPs,
IPv6/IP literals, credentials and alternative ports. DNS resolves IPv4 records,
validates every answer, and pins a validated address into the HTTP socket lookup;
redirects receive the same checks. Website requests receive no user cookies or
Authorization header. Only bounded text metadata is returned; HTML is never
injected into a client. Responses are not publicly cached.

Deploy the web changes after merging so the native preview endpoint is available.
No SQL migration or Edge Function deployment is needed. Link UI itself uses
existing native APIs, but PR #313 also adds Lottie: the combined PR still needs a
new 1.3.6 APK. Do not OTA that combined change to 1.3.5.

After installing root and native dependencies, run `npm run test:links`,
`npm run test:emoji`, and both TypeScript checks. Tests cover parsing, readable
payload preservation, URL opening/parent event isolation, no preview work on
mount, recycled row state, cache/concurrency, metadata limits, forbidden network
addresses, pinned DNS, redirect checks, and cancellation during DNS lookup.
Live-site and physical-device validation remain release checks.

Adding forty more eligible Lottie assets is not part of this link change. The
existing lazy source lookup and two-player limit can support a larger catalogue;
asset complexity, download size and low-memory-device behavior still need to be
checked when choosing those files.
