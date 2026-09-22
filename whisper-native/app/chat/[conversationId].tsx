import ConversationScreen from "../conversation";

/** Compatibility route for links that use the older /chat/:conversationId path. */
export default function ChatConversationScreen() {
  return <ConversationScreen />;
}
