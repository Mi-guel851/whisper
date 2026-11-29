# UI refinement validation

- Fixes native message-menu bubble measurement, disjoint reaction/preview/action layout, scrollable long previews, and retained exit frames.
- Speeds shared web/native spring tokens and keeps measured source morphs visible through exit. Account navigation waits for exit completion.
- Moves appearance and help/legal links into searchable settings; language overrides sit behind a single automatic-by-default row.
- Keeps native auth content inside clipped rim-safe bands without typing-driven scale changes. Splits complete-profile details into compact panels; original persistence and recovery sequence remain.

Validation: web/native TypeScript; spring contract, popup/auth layout, platform motion and UI regression tests; Next production build; Android release Metro bundle. Physical-device frame-rate and OEM keyboard tests remain to be done.

## Changed files
- `app/settings/page.tsx`
- `components/Modal.tsx`
- `components/SourceMorphPanel.tsx`
- `components/profile/ProfileOptionsSheet.tsx`
- `lib/motion.ts`
- `lib/springs.ts`
- `shared/settingsSearch.ts`
- `tests/spring-contract.test.mjs`
- `whisper-native/app/complete-profile.tsx`
- `whisper-native/app/conversation.tsx`
- `whisper-native/app/settings.tsx`
- `whisper-native/components/AnnouncementPrompt.tsx`
- `whisper-native/components/MorphSheet.tsx`
- `whisper-native/components/Sheet.tsx`
- `whisper-native/components/SocialFollowPrompt.tsx`
- `whisper-native/components/SpringModal.tsx`
- `whisper-native/components/auth/PasswordStrength.tsx`
- `whisper-native/components/chat/MessageActionMenu.tsx`
- `whisper-native/components/ui/AuthShell.tsx`
- `whisper-native/components/ui/authLayout.ts`
- `whisper-native/lib/messageMenuLayout.ts`
- `whisper-native/lib/popupAnim.ts`
- `whisper-native/lib/springs.ts`
- `whisper-native/screens/profile/AccountOptionsSheet.tsx`
- `whisper-native/tests/popup-auth-layout.test.cjs`
- `whisper-native/tests/spring-motion.test.cjs`
- `whisper-native/tests/ui-refinement.test.cjs`
