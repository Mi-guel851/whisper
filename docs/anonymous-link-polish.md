# Anonymous link and auth rim update

The public anonymous-message page reuses the existing five-row CSS Whisper word wall. Its single frosted card uses a masked, travelling cyan/blue/purple rim; both requested privacy footnotes are removed. The same masked rim is restored on the web auth shell. Reduced-motion freezes these effects.

Native login, signup, email signup, password recovery and profile completion explicitly opt into the restored auth rim. Other app cards remain static. The native implementation uses a native-driver transform with `isInteraction: false`, stops through navigation focus cleanup and app backgrounding, and parks the light under reduced-motion.

Public-feed cards no longer contain the Message me CTA or its navigation handler. Profile Message buttons remain. Friends badges have blue text, border and tint on both clients.

The public sender form checks only the signed-in viewer's own username, blocks the owner's composer, handles auth changes without stale lookup results and retries on reconnect. The API rejects self-sends by authenticated user ID before text insertion or image upload. A signed-out/incognito guest cannot be identified as the account owner; preventing that would require sign-in for every anonymous sender.

Deploy the web changes and publish a compatible native OTA or rebuild an APK. No new native dependency, SQL migration or Edge Function deployment is required. Automated checks cover sender gates, API rejects and animation lifecycle; physical Android and browser visual verification remain separate checks.
