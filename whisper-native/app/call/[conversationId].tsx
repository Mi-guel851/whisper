import CallScreen from "../call";

/**
 * Compatibility route for legacy conversation-specific call links.
 * The root CallSessionProvider owns the actual call surface.
 */
export default function ConversationCallScreen() {
  return <CallScreen />;
}
