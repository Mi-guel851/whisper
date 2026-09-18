WHISPER NATIVE 2.0
MASTER CRAFT DESIGN + IMPLEMENTATION PROMPT
END-TO-END NATIVE APP REDESIGN SPECIFICATION

DOCUMENT PURPOSE
This document is the master instruction set for redesigning and shipping the Whisper native mobile application.

Whisper is an anonymous messaging/social platform whose native app should provide feature parity with the existing Whisper website while delivering a substantially more premium, polished, mobile-native experience.

IMPORTANT:
This is a REDESIGN + PRODUCT-POLISH + NATIVE-UX implementation, not a request to throw away the existing Whisper product.

The agent must first audit the existing native app and the existing Whisper web app, understand the current routes/features/backend integrations, create a feature/screen parity map, and then implement the redesign without breaking existing functionality.

============================================================
1. PRODUCT VISION
============================================================

Whisper Native 2.0 should feel like a premium, modern, privacy-focused anonymous social network.

Core product idea:
"Anonymous. Connected."

The visual identity should communicate:
- Privacy
- Mystery
- Trust
- Modern social interaction
- Premium technology
- Smoothness
- Simplicity
- Depth

The native app should NOT look like a basic mobile wrapper around a website.

It should feel deliberately designed for iOS/Android phones.

The website remains the product source of truth for feature coverage. The native application is the mobile-native expression of the same complete Whisper ecosystem.

Do NOT remove a website feature simply because it is inconvenient to implement on mobile.

If an existing website feature does not yet have a native screen, create the appropriate native screen/flow.

============================================================
2. NON-NEGOTIABLE PRODUCT RULES
============================================================

1. Preserve existing Whisper functionality.
2. Preserve existing Supabase backend integrations.
3. Preserve authentication behavior unless improving it without breaking compatibility.
4. Preserve existing database structures unless migration is genuinely required.
5. Preserve RLS and strengthen it where necessary.
6. Preserve Paystack/coin functionality.
7. Preserve verification workflow.
8. Preserve messaging/realtime functionality.
9. Preserve calling functionality.
10. Preserve moderation/reporting functionality.
11. Do not expose service-role credentials in the client.
12. Do not move privileged operations into client-side code.
13. Do not fake successful payments, verification, notifications, or backend operations.
14. Do not replace functional backend logic with mock data in production.
15. Do not create dead buttons or placeholder screens.
16. Every major interaction must have loading, success, empty, error, and retry states where applicable.
17. The application must be production-ready, not merely visually impressive.
18. Security must be considered at every layer.
19. Accessibility must not be sacrificed for aesthetics.
20. Performance must remain a first-class requirement.

============================================================
3. FIRST TASK: AUDIT BEFORE CODING
============================================================

Before changing UI, inspect the entire existing project.

Audit:
- Native app routes
- Navigation
- Components
- Screens
- Authentication
- Supabase client
- Supabase queries
- Realtime subscriptions
- Storage
- Coin system
- Paystack integration
- Verification
- Notifications
- Calls/WebRTC
- Feed
- Posts
- Comments
- Reactions
- Profiles
- Friends/social connections
- Settings
- Reports
- Blocking
- Moderation
- Rate limiting
- Deep links
- Push notifications
- App permissions
- Splash configuration
- Native configuration
- Environment variables
- Error handling
- Loading states
- Existing animations

Then audit the Whisper website.

Create an internal feature parity checklist:

WEB FEATURE
NATIVE SCREEN/FLOW
STATUS
BACKEND DEPENDENCIES
MISSING WORK
SECURITY NOTES

Do not redesign blindly.

Do not remove functionality simply because the existing UI is ugly.

============================================================
4. MASTER VISUAL LANGUAGE
============================================================

The defining visual language of Whisper Native 2.0 is:

PREMIUM DARK GLASSMORPHISM.

Base environment:
- Near-black background
- Deep charcoal
- Very dark navy/blue undertones
- Controlled cyan/blue accents
- Violet/purple accents
- Magenta accents used sparingly
- White/off-white typography
- Muted gray secondary typography

The app should feel cinematic but not cluttered.

Avoid:
- Excessive giant circles
- Random gradients
- Too many colors
- Excessive glow
- Cheap-looking neon effects
- Overly thick borders
- Huge empty spaces
- Excessive glass layers
- Excessive shadows
- Inconsistent corner radii
- Random typography sizes

The aesthetic should be:
"dark premium glass social network."

============================================================
5. GLASS DESIGN SYSTEM
============================================================

Glass should be used throughout the app:

- Headers
- Bottom navigation
- Hero sections
- Cards
- Profile containers
- Feed posts
- Input fields
- Search
- Modals
- Popups
- Bottom sheets
- Menus
- Dialogs
- Verification flow
- Coin purchase flow
- Call controls
- Floating controls
- Status elements
- Settings groups
- Notification cards
- Message composition surfaces

However, DO NOT blindly apply maximum blur everywhere.

Create three glass levels.

GLASS LEVEL 1 — SUBTLE
Use for:
- Headers
- Navigation
- Small controls
- Inputs

Characteristics:
- High transparency
- Low/moderate blur
- Thin border
- Minimal shadow

GLASS LEVEL 2 — MEDIUM
Use for:
- Cards
- Hero containers
- Feed posts
- Profile panels
- Content groups

Characteristics:
- Medium opacity
- Medium blur
- Subtle highlight
- Thin translucent border
- Controlled depth

GLASS LEVEL 3 — STRONG
Use for:
- Modals
- Bottom sheets
- Popups
- Menus
- Call overlays
- Important focused surfaces

Characteristics:
- Higher opacity
- Stronger blur
- Strong separation from background
- Clear accessibility contrast

============================================================
6. PERFORMANCE-FIRST GLASS
============================================================

Never implement glass as an uncontrolled collection of expensive full-screen blur layers.

Rules:
- Prefer native/platform-optimized blur/material implementations.
- Keep blur regions limited.
- Avoid stacking multiple large blur surfaces.
- Avoid continuously animating expensive blur effects.
- Reuse glass components.
- Prefer GPU-friendly transforms/opacity for animation.
- Avoid animating large layout trees unnecessarily.
- Use static translucent fallbacks where true blur is too expensive.
- Detect low-performance conditions where practical.
- Reduce decorative animation on low-end devices.
- Maintain readable UI if blur is unavailable.

Fallback visual:
translucent dark surface + subtle border + gradient tint + shadow.

The app should still look premium without real blur.

============================================================
7. DESIGN TOKENS
============================================================

Create centralized design tokens.

Tokens should cover:
- Backgrounds
- Glass backgrounds
- Glass borders
- Primary text
- Secondary text
- Muted text
- Accent colors
- Error
- Warning
- Success
- Info
- Border radii
- Spacing
- Typography
- Shadows
- Blur levels
- Animation durations
- Animation easing
- Icon sizes
- Button heights

Do not hard-code random values screen by screen.

Create reusable primitives such as:
GlassView
GlassCard
GlassHeader
GlassButton
GlassInput
GlassModal
GlassBottomSheet
GlassChip
GlassAvatar
GlassBadge
GlassIconButton
GlassDivider
GlassSkeleton

============================================================
8. TYPOGRAPHY
============================================================

Typography must be modern and highly readable.

Use a consistent font family available to the native project.

Hierarchy:
- Display
- Large title
- Screen title
- Section title
- Body
- Secondary body
- Caption
- Metadata
- Button label

Avoid excessive font-weight changes.

Headlines should be strong.
Body copy should be calm and readable.
Metadata should be visually subordinate.

Do not let typography compete with glass effects.

============================================================
9. ICONOGRAPHY
============================================================

Use one coherent icon system.

Rules:
- Consistent stroke weight
- Consistent size
- Consistent optical alignment
- Avoid mixing unrelated icon libraries unnecessarily
- Icons must have accessible labels where needed
- Destructive actions should be visually clear
- Touch targets should be appropriately sized

============================================================
10. APP LAUNCH + PREMIUM SPLASH SCREEN
============================================================

The launch experience must feel premium from the first frame.

Splash sequence concept:

1. Near-black background appears.
2. A subtle ambient light/glow exists in the background.
3. Whisper ghost/logo fades/scales into view.
4. A soft glass orb/surface forms around the logo.
5. A controlled light sweep passes through the glass.
6. "Whisper" wordmark appears.
7. Optional small tagline:
   "Anonymous. Connected."
8. Logo/glass gently transitions toward the first screen.
9. App content appears without an abrupt visual jump.

Target duration:
approximately 1–2 seconds when a splash animation is appropriate.

Rules:
- Do not block startup unnecessarily.
- Never make users watch a long animation on every launch.
- Avoid expensive blur animation during startup.
- Use native splash configuration where required.
- Ensure correct behavior on cold start, warm start, and resume.
- Respect reduced-motion accessibility settings where possible.
- Do not show Expo development/debug notification UI in production.

============================================================
11. ONBOARDING
============================================================

Create a premium, minimal onboarding experience.

Possible concepts:
1. Welcome to Whisper
2. Anonymous messaging
3. Social discovery
4. Privacy and control
5. Create your Whisper link

Do not over-explain.

Allow users to move quickly into the product.

Onboarding should:
- Use glass surfaces
- Use subtle animated visuals
- Avoid huge text that causes overflow
- Work on small phones
- Support safe areas
- Have clear skip/continue controls

============================================================
12. AUTHENTICATION
============================================================

Redesign:
- Login
- Sign up
- Forgot password
- Reset password
- Email verification if applicable
- Google authentication if already supported
- Session restoration
- Authentication errors

The current signup screen must be redesigned.

Problems to eliminate:
- Oversized card
- Inconsistent field styling
- Strange browser/autofill-looking states
- Excessive decoration
- Weak hierarchy
- Poor spacing
- Mobile overflow

Use:
- Glass form container
- Clear labels
- Native keyboard behavior
- Password visibility toggle
- Validation
- Loading states
- Error messages
- Accessible focus states

Never expose passwords or sensitive auth information in logs.

============================================================
13. MAIN NAVIGATION
============================================================

Design a premium native navigation system.

Likely primary areas:
- Home
- Feed
- Messages
- Notifications
- Profile

Adapt this based on the existing website/app feature set.

Use:
- Glass bottom tab bar
- Active icon state
- Subtle active glow
- Optional notification badges
- Native-safe-area handling
- Smooth tab transitions

Do not overcrowd navigation.

Secondary functionality can live inside:
- Profile
- Menus
- Sheets
- Settings

============================================================
14. HOME
============================================================

The home experience should immediately communicate Whisper's purpose.

Possible content:
- Greeting
- Whisper link
- Copy/share link
- Recent activity
- New anonymous messages
- Feed preview
- Coins
- Verification status
- Social activity

Use modular glass cards.

Prioritize the most important action:
receiving/sharing anonymous messages.

============================================================
15. WHISPER LINK
============================================================

Create a polished link management experience.

Functions:
- View personal link
- Copy link
- Share link
- Open/share externally
- QR code if supported
- Link preview
- Privacy controls where applicable

Make link sharing feel like a core Whisper action.

============================================================
16. INBOX / MESSAGES
============================================================

Redesign the message list.

Include:
- Recent conversations/messages
- Read/unread states
- Timestamps
- Message previews
- Anonymous sender representation
- Search if applicable
- Empty state
- Loading skeleton
- Pull-to-refresh if appropriate

Conversation screen:
- Clean header
- Message history
- Reactions
- Media/voice notes if supported
- Composer
- Attachment controls
- Report/block actions
- Read state where appropriate

Anonymous identity must remain protected.

============================================================
17. MESSAGE COMPOSER
============================================================

Build a polished native composer.

Support existing capabilities such as:
- Text
- Photos
- Voice notes
- Reactions
- Attachments where supported

Use:
- Glass input
- Native keyboard handling
- Dynamic height
- Send animation
- Recording state
- Upload progress
- Error/retry

Never reveal hidden sender identity through client data.

============================================================
18. PUBLIC FEED
============================================================

The feed should feel like a modern social network.

Post card:
- Avatar/identity treatment
- Username/display information
- Verified badge where applicable
- Timestamp
- Post content
- Media
- Reactions
- Comments
- Share/action menu

Use glass cards without making each post look like a giant floating rectangle.

Feed:
- Smooth scrolling
- Skeleton loading
- Pull-to-refresh
- Pagination/infinite scrolling
- Empty state
- Error state
- Retry

Public-feed RLS must allow only the access actually required.

============================================================
19. CREATE POST
============================================================

Create a polished creation flow.

Support whatever the website currently supports:
- Text
- Images
- Other media

Features:
- Character limits
- Upload progress
- Preview
- Remove media
- Cancel
- Publish
- Draft protection where appropriate
- Validation

Implement server-side moderation before or during publication according to the existing architecture.

============================================================
20. COMMENTS + REACTIONS
============================================================

Comments:
- Native bottom sheet or dedicated screen
- Threaded layout if supported
- Reply
- Delete own comment
- Report
- Block where appropriate

Reactions:
- Fast interaction
- Optimistic UI only where safely reconciled with server state
- Server-authoritative final state
- Prevent duplicate manipulation

============================================================
21. PROFILES
============================================================

Profile should feel premium.

Include:
- Avatar
- Username
- Display name if applicable
- Verified badge
- Bio
- Whisper link
- Social stats
- Posts
- Settings access
- Coins
- Verification entry point

Profile header can use layered glass:
- Background ambient gradient
- Glass profile panel
- Avatar floating above surface
- Badge beside identity

Do not overdecorate.

============================================================
22. VERIFIED BADGE
============================================================

Verification is a paid application.

Price:
40 coins.

Important:
PAYMENT DOES NOT AUTOMATICALLY GRANT THE VERIFIED BADGE.

User flow:
1. User opens Profile.
2. User selects verification.
3. Show benefits/requirements as currently defined by product.
4. Show cost: 40 coins.
5. Confirm purchase/application.
6. Securely deduct 40 coins.
7. Create verification application.
8. Show:
   "Application submitted successfully."
9. Show:
   "Your application is being reviewed by Whisper moderators."
10. Status becomes Pending.
11. Admin/moderator reviews.
12. Admin can approve or reject.
13. Badge appears only after approval.
14. User receives notification when review is completed if notifications are enabled.
15. Badge expires according to the currently approved product duration and must not be treated as permanent unless the backend says so.

Do not activate the badge from client code.

Coin deduction and application creation should be atomic and server-controlled.

============================================================
23. COINS + STORE
============================================================

Existing coin store must remain functional.

Redesign:
- Coin balance
- Coin packages
- Purchase flow
- Transaction history if available
- Verification purchase/application
- Success/failure states

Use Paystack securely.

Rules:
- Client cannot award itself coins.
- Client cannot alter transaction status.
- Server verifies payment.
- Webhook signatures must be verified.
- Duplicate webhook processing must be prevented.
- Coin crediting must be idempotent.
- Sensitive operations should use secure server routes, Edge Functions, or database RPCs.

============================================================
24. NOTIFICATIONS
============================================================

Build a premium notification center.

Potential notification types:
- New whisper
- Friend request
- Accepted request
- Reaction
- Comment
- Verification submitted
- Verification approved
- Verification rejected
- Badge status
- Coin/payment event
- Call event

Support:
- Read/unread
- Mark as read
- Deep linking
- Empty state
- Skeleton loading

Push notifications must not leak private anonymous information in insecure ways.

============================================================
25. VOICE CALLING
============================================================

Calling should feel like a real social-app calling experience.

Screens/states:
- Calling
- Ringing
- Incoming call
- Connected
- Muted
- Speaker
- Bluetooth/audio route where supported
- Connection quality
- Reconnecting
- Call ended
- Declined
- Failed
- Permission denied

Use WebRTC where already implemented.

STUN/TURN configuration must remain secure.

Do not expose private infrastructure credentials.

Call UI:
- Large avatar/identity treatment
- Glass call panel
- Ambient animated background
- Clear call controls
- Large end-call control
- Subtle connection animation

Do not use expensive continuous effects while the call is active.

============================================================
26. SETTINGS
============================================================

Settings should be organized into glass sections.

Possible groups:
ACCOUNT
- Profile
- Email
- Password
- Username

PRIVACY
- Anonymous messaging controls
- Blocking
- Visibility
- Notifications

SECURITY
- Session management
- Password
- Login security

APP
- Theme
- Appearance
- Sound
- Haptics
- Motion

SUPPORT
- Help
- Report a problem
- Terms
- Privacy Policy
- About Whisper

ACCOUNT ACTIONS
- Log out
- Delete account

============================================================
27. BLOCKING + REPORTING
============================================================

Provide clear native flows for:
- Block user
- Unblock user
- Report message
- Report post
- Report comment
- Report profile
- Report abuse

Use confirmation sheets.

Do not expose private reporter information unnecessarily.

============================================================
28. MODERATION
============================================================

Public content must be protected by moderation.

Existing server-side moderation architecture should be preserved/improved.

Moderation may apply to:
- Posts
- Comments
- Other public content

Possible actions:
- Reject
- Remove
- Block publication
- Flag for review

Do not rely only on client-side moderation.

============================================================
29. FRIEND/SOCIAL SYSTEM
============================================================

If the web product supports friend requests or social connections, implement complete native flows.

States:
- Add
- Pending
- Accepted
- Cancelled
- Declined
- Blocked

Rate-limit sensitive social actions.

Current known requirement:
Repeated friend requests/public-feed activity should be protected by server-side rate limiting, including the existing cooldown rules.

Never rely on a client-side timer alone for enforcement.

============================================================
30. SEARCH / DISCOVERY
============================================================

If supported by the web app, create native search.

Possible search targets:
- Users
- Posts
- Public content

Include:
- Search field
- Recent searches if supported
- Results
- Empty state
- No-result state
- Loading state
- Error state

Respect privacy and RLS.

============================================================
31. MEDIA
============================================================

Use native media handling where appropriate.

Support:
- Image picker
- Camera where supported
- Image preview
- Upload progress
- Compression/resizing where appropriate
- Permissions
- Error states

Storage must remain protected by proper Supabase policies.

Avoid permanently exposing private storage objects.

============================================================
32. ANIMATIONS
============================================================

Animation philosophy:
SUBTLE, FAST, PREMIUM.

Use animations for:
- Splash
- Screen transitions
- Tab switching
- Modal presentation
- Button feedback
- Reaction feedback
- Message sending
- Notifications
- Call state
- Verification status
- Loading transitions

Avoid:
- Constant background motion
- Excessive parallax
- Large blur animation
- Long transitions
- Bouncy gimmicks

Respect reduced-motion settings.

============================================================
33. MICROINTERACTIONS
============================================================

Add polished feedback:
- Haptic tap on important actions
- Button press scale
- Subtle glass highlight
- Reaction animation
- Copy confirmation
- Share confirmation
- Payment success
- Verification submitted
- Pull-to-refresh feedback
- Skeleton shimmer where appropriate

Every microinteraction should have a purpose.

============================================================
34. LOADING STATES
============================================================

Never show ugly blank screens.

Create:
- Glass skeleton cards
- Shimmer
- Placeholder avatars
- Content placeholders
- Button loading states

Loading states should resemble the final UI structure.

============================================================
35. EMPTY STATES
============================================================

Every major section needs an intentional empty state.

Examples:
- No whispers yet
- No conversations
- No notifications
- No posts
- No comments
- No friends
- No coin transactions
- No verification application

Empty states should be helpful, not merely:
"No data."

============================================================
36. ERROR STATES
============================================================

Errors must be understandable.

Use:
- Clear message
- Retry
- Relevant action
- Non-technical wording

Never expose raw database errors, stack traces, secret information, or internal implementation details.

============================================================
37. ACCESSIBILITY
============================================================

Implement:
- Sufficient text contrast
- Accessible touch targets
- Screen reader labels
- Dynamic text where practical
- Reduced motion
- Keyboard-safe forms
- Accessible dialogs
- Clear focus/pressed states

Do not rely on color alone to communicate state.

============================================================
38. RESPONSIVE NATIVE LAYOUT
============================================================

The app must work across:
- Small Android phones
- Large Android phones
- iPhones with notches
- Dynamic Island devices
- Devices with navigation bars
- Different aspect ratios
- Different font scaling settings

Never hard-code screen dimensions.

Use:
- Safe areas
- Flex layouts
- Responsive spacing
- Keyboard-aware containers
- Scrollable content
- Dynamic sizing

============================================================
39. NATIVE PLATFORM POLISH
============================================================

Use native capabilities where they improve UX:
- Haptics
- Native share sheet
- Clipboard
- Keyboard behavior
- Status bar
- Safe area
- Push notifications
- Deep linking
- App icon
- Splash configuration
- Permissions
- Audio routing
- Native media picker

The app should feel native, not like a website inside an app.

============================================================
40. SECURITY / SUPABASE RLS
============================================================

NON-NEGOTIABLE.

Every created or modified Supabase table must have RLS enabled.

Every relevant table must have explicit:
- SELECT
- INSERT
- UPDATE
- DELETE

policies as appropriate.

Default posture:
DENY unless explicitly allowed.

Normal rule:
Users can access only their own rows.

Explicit exceptions:
Features such as public feeds may require authenticated users to read public content.

Security-sensitive operations:
- Coin deductions
- Coin credits
- Verification state
- Streak updates
- Rate-limit writes
- Moderation decisions
- Payment confirmation
- Privileged administrative operations

must be server-controlled.

Never expose the Supabase service-role key to the client.

============================================================
41. PAYMENT SECURITY
============================================================

Paystack must be treated as untrusted until server verification succeeds.

Implement:
- Server-side payment verification
- Webhook verification
- HMAC-SHA512 validation where applicable
- Idempotency
- Duplicate transaction protection
- Secure coin crediting
- Transaction records
- Auditability

Never:
- Trust client payment status
- Trust client coin balance
- Award coins solely because the client says payment succeeded

============================================================
42. DATABASE TRANSACTION SAFETY
============================================================

Operations such as verification application + coin deduction should be atomic.

Example:

BEGIN
Check authenticated user
Check sufficient balance
Lock/check balance safely
Deduct 40 coins
Create verification application
Create transaction/audit record
COMMIT

If any critical step fails:
ROLLBACK

Prevent:
- Double spending
- Race conditions
- Duplicate applications
- Replay attacks
- Client manipulation

============================================================
43. ADMIN / MODERATOR
============================================================

Native users do not receive admin privileges.

Admin functionality remains appropriately protected.

Verification workflow:
Pending
Approved
Rejected
Expired

Only authorized moderators/admins can change final verification status.

Native app should correctly display server-authoritative status.

============================================================
44. REALTIME SECURITY
============================================================

Supabase Realtime subscriptions must respect authorization.

Do not use realtime as a way to bypass RLS.

Properly clean up subscriptions when screens unmount.

Prevent:
- Duplicate subscriptions
- Memory leaks
- Unauthorized event access
- Stale event listeners

============================================================
45. PERFORMANCE
============================================================

Performance targets:
- Fast launch
- Smooth scrolling
- Minimal dropped frames
- Efficient image loading
- Lazy loading where appropriate
- Pagination
- Virtualized lists for large datasets
- Limited blur regions
- Efficient animations
- No unnecessary rerenders

Profile performance on both high-end and lower-end Android devices.

Do not optimize by destroying the visual identity.

Instead use:
real glass on capable devices,
optimized translucent glass on constrained devices.

============================================================
46. OFFLINE / NETWORK RESILIENCE
============================================================

Handle:
- Slow network
- Temporary disconnect
- Reconnection
- Failed uploads
- Failed messages
- Failed reactions
- Call connection failures

Show clear connection state.

Never falsely report success when the server has not confirmed the operation.

============================================================
47. DEEP LINKS
============================================================

Support appropriate deep links for:
- Whisper profiles
- Whisper links
- Posts
- Messages where safe
- Notifications
- Verification status
- Calls where applicable

Deep links must respect authentication and privacy.

Do not expose private message content through URL parameters.

============================================================
48. PUSH NOTIFICATIONS
============================================================

Implement production-ready push notification behavior if already supported.

Handle:
- Permission request
- Token registration
- Token refresh
- Foreground notifications
- Background notifications
- Notification tap/deep link
- Logout/device cleanup

Do not put private anonymous information into insecure notification payloads.

============================================================
49. DESIGN COMPONENT ARCHITECTURE
============================================================

Build reusable components instead of screen-specific duplication.

Suggested architecture:

/components
  /glass
  /navigation
  /buttons
  /inputs
  /cards
  /avatars
  /messages
  /feed
  /profile
  /notifications
  /calls
  /payments
  /verification
  /modals
  /loading

Create consistent variants rather than creating one-off UI components.

============================================================
50. SCREEN INVENTORY
============================================================

At minimum audit and implement every screen that exists on the current website/native app.

Expected categories:

LAUNCH
- Splash
- App loading
- Update/maintenance if applicable

AUTH
- Welcome
- Login
- Sign up
- Forgot password
- Reset password
- Verification

ONBOARDING
- Intro
- Privacy
- Create link

CORE
- Home
- Whisper link
- Inbox
- Conversation
- Send whisper

SOCIAL
- Feed
- Post
- Create post
- Comments
- Reactions
- Search
- Friends/connections
- User profile

ACCOUNT
- Profile
- Edit profile
- Settings
- Privacy
- Security

MONETIZATION
- Coin balance
- Coin store
- Checkout
- Transaction history

VERIFICATION
- Verification landing
- Application
- Payment confirmation
- Pending status
- Approved
- Rejected
- Expired

COMMUNICATION
- Calls
- Incoming call
- Outgoing call
- Active call
- Call ended
- Call error

SYSTEM
- Notifications
- Reports
- Blocks
- Help
- Terms
- Privacy
- About
- Logout
- Delete account

This is a baseline. The actual website audit determines the final inventory.

============================================================
51. MODAL / POPUP SYSTEM
============================================================

Every popup should use the glass design language.

Create standardized:
- Alert
- Confirmation
- Bottom sheet
- Action sheet
- Toast
- Success dialog
- Error dialog
- Purchase confirmation
- Verification confirmation

Avoid stacking multiple modals.

Use:
- Backdrop
- Glass surface
- Clear hierarchy
- Primary action
- Secondary action
- Close gesture where appropriate

============================================================
52. TOAST SYSTEM
============================================================

Create premium lightweight toast notifications.

Examples:
"Link copied"
"Application submitted"
"Post published"
"Message sent"
"Payment verified"
"Something went wrong"

Toasts should:
- Be short
- Be non-blocking
- Use glass
- Have clear status icon
- Automatically dismiss where appropriate

============================================================
53. BRANDING
============================================================

Whisper brand should become recognizable.

Core elements:
- Whisper ghost
- Whisper wordmark
- Anonymous/mystery concept
- Glass
- Dark environment
- Controlled gradient accents

Do not use the ghost emoji as a substitute for proper branding if an official Whisper asset exists.

Use proper vector/image assets.

============================================================
54. HOME HERO
============================================================

The hero should be redesigned from the current web-like implementation.

Native hero:
- Glass container
- Clear headline
- Short supporting text
- Primary CTA
- Secondary action
- Ambient background
- Optional subtle animation

Avoid the current giant decorative background circles dominating the screen.

The hero should adapt naturally to small phones.

============================================================
55. PROFILE HERO
============================================================

Use:
- Ambient gradient
- Glass profile card
- Avatar
- Verification badge
- Username
- Bio
- Link/share
- Stats

Allow the profile to feel rich without excessive decoration.

============================================================
56. FEED VISUAL SYSTEM
============================================================

Posts should feel like floating glass surfaces over a deep ambient background.

Use:
- Consistent card radius
- Consistent padding
- Clear author row
- Media aspect ratios
- Action row
- Reaction state
- Comment count

Avoid making every post visually identical if media content differs.

============================================================
57. MESSAGE VISUAL SYSTEM
============================================================

Conversation screen should feel intimate and private.

Use:
- Dark glass composer
- Soft message surfaces
- Clear timestamps
- Distinct incoming/outgoing treatment
- Voice-note waveform if supported
- Media previews
- Reaction controls

Keep anonymous identity visually consistent.

============================================================
58. CALL VISUAL SYSTEM
============================================================

Call screen:
- Full dark ambient background
- Glass identity panel
- Large avatar
- Connection status
- Timer
- Glass controls
- Clear end-call action

Incoming call:
- Full-screen premium treatment
- Accept
- Decline
- Optional mute/silence behavior

============================================================
59. VERIFICATION VISUAL SYSTEM
============================================================

Make verification feel premium without implying guaranteed approval.

Display:
- Verified badge preview
- 40 coin cost
- Application explanation
- Review status
- Estimated process wording only if the backend/product actually defines it

States must be visually distinct:
Pending
Approved
Rejected
Expired

============================================================
60. COIN STORE VISUAL SYSTEM
============================================================

Use:
- Glass coin cards
- Clear coin quantities
- Clear prices
- Secure checkout messaging
- Purchase states

Do not use manipulative countdowns or fake scarcity.

============================================================
61. ACCESSIBILITY + PRIVACY COPY
============================================================

Copy should be:
- Concise
- Friendly
- Clear
- Non-technical
- Honest

Avoid claiming:
"100% secure"
"completely untraceable"
"impossible to identify"

unless those claims can genuinely be guaranteed.

Whisper should communicate anonymity without making unrealistic security promises.

============================================================
62. QA REQUIREMENTS
============================================================

Before release, test:

AUTH
- Signup
- Login
- Logout
- Password reset
- Session restore

MESSAGING
- Send
- Receive
- Realtime
- Media
- Voice notes
- Blocking
- Reporting

SOCIAL
- Feed
- Post
- Comment
- Reaction
- Friend flow
- Rate limits

COINS
- Purchase
- Payment verification
- Duplicate webhook
- Balance updates
- Transaction records

VERIFICATION
- Apply
- Insufficient balance
- Pending
- Admin approval
- Admin rejection
- Badge activation
- Expiry
- Notification

CALLING
- Permissions
- Incoming
- Outgoing
- Connect
- Mute
- Speaker
- End
- Reconnect
- Failure

NOTIFICATIONS
- Registration
- Foreground
- Background
- Tap/deep link

SECURITY
- RLS
- Unauthorized access
- IDOR attempts
- Client manipulation
- Service-role exposure
- Payment manipulation
- Coin manipulation

UI
- Small Android
- Large Android
- iPhone
- Notch/Dynamic Island
- Keyboard
- Rotation if supported
- Accessibility text sizes

============================================================
63. FINAL VISUAL QUALITY BAR
============================================================

The finished application must NOT look like:
- A website wrapped in React Native
- A template
- A generic AI-generated UI
- A collection of unrelated screens
- A neon gaming app
- A cluttered dashboard

It should look like:
- A coherent premium social platform
- Purpose-built native mobile software
- High-quality glass UI
- Strong typography
- Excellent spacing
- Sophisticated motion
- Clean hierarchy
- Responsive interaction
- Professional production software

============================================================
64. IMPLEMENTATION ORDER
============================================================

PHASE 1
Audit current native + web product.

PHASE 2
Create design tokens and reusable glass component system.

PHASE 3
Implement premium splash and launch flow.

PHASE 4
Redesign authentication/onboarding.

PHASE 5
Implement navigation shell.

PHASE 6
Redesign home/profile/link.

PHASE 7
Redesign messages/conversations.

PHASE 8
Redesign feed/posts/comments/reactions.

PHASE 9
Redesign notifications/social connections.

PHASE 10
Redesign coins/Paystack.

PHASE 11
Redesign verification.

PHASE 12
Redesign calling/WebRTC.

PHASE 13
Settings/privacy/security/support.

PHASE 14
Loading/error/empty states.

PHASE 15
Performance/accessibility/security audit.

PHASE 16
Full device testing and release hardening.

============================================================
65. IMPORTANT AGENT BEHAVIOR
============================================================

DO NOT:
- Rewrite the entire backend unnecessarily.
- Delete existing working functionality.
- Replace Supabase with another backend.
- Disable RLS to make features easier.
- Put secrets in the client.
- Use mock data as a final implementation.
- Hard-code screen dimensions.
- Add blur indiscriminately.
- Make every animation continuous.
- Create fake payment success.
- Automatically grant verification after payment.
- Expose anonymous sender identity.
- Ignore small-screen devices.

DO:
- Inspect first.
- Reuse existing logic where sound.
- Refactor where necessary.
- Create reusable components.
- Keep business logic separate from presentation.
- Keep server-authoritative operations server-side.
- Maintain feature parity.
- Improve UX.
- Improve performance.
- Test every flow.
- Keep the design system consistent.

============================================================
66. DEFINITION OF DONE
============================================================

Whisper Native 2.0 is complete only when:

1. Every relevant website feature has a native equivalent.
2. Every major native screen has been visually redesigned.
3. Splash screen is premium and animated.
4. Glass design language is consistent across the app.
5. Blur is performance-conscious.
6. Navigation is polished.
7. Auth is polished.
8. Messaging is polished.
9. Feed is polished.
10. Profiles are polished.
11. Notifications are polished.
12. Coins/payment are polished and secure.
13. Verification is polished and server-controlled.
14. Calling is polished and functional.
15. Settings/security/privacy are complete.
16. Loading/error/empty states exist.
17. Accessibility is addressed.
18. RLS remains enforced.
19. Privileged operations remain server-side.
20. Payment verification is secure.
21. No production secrets are exposed.
22. No major feature is represented by a dead button.
23. The app performs well on lower-end devices.
24. The UI remains beautiful when real blur is reduced/fallback is used.
25. The app feels like one coherent product from splash screen to final settings screen.

============================================================
FINAL INSTRUCTION TO THE CODING AGENT
============================================================

Treat this document as the MASTER PRODUCT + DESIGN + ENGINEERING SPECIFICATION for Whisper Native 2.0.

Do not merely restyle the current screens.

First understand the complete Whisper product.

Then build a coherent native design system and apply it end-to-end.

The goal is for a user to launch Whisper and immediately experience:

PREMIUM SPLASH
→
SMOOTH ONBOARDING/AUTH
→
BEAUTIFUL GLASS NAVIGATION
→
ANONYMOUS MESSAGING
→
SOCIAL FEED
→
PROFILES
→
NOTIFICATIONS
→
COINS
→
VERIFICATION
→
VOICE CALLING
→
SETTINGS/PRIVACY

with every screen feeling like it belongs to the same application.

The final result should be visually impressive without sacrificing:
performance,
accessibility,
privacy,
security,
RLS,
backend integrity,
payment integrity,
anonymous identity protection,
or maintainability.

Build Whisper Native 2.0 as a production-quality native social application, not as a visual mockup.
