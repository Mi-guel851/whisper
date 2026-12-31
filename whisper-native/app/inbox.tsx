import InboxScreen from "@/screens/InboxScreen";

/**
 * The DM inbox page, opened instantly from the header chat icon
 * (route shell prefetched in the background + on press-in; rows paint
 * cache-first from the local store, no skeleton flash).
 */
export default function InboxRoute() {
  return <InboxScreen />;
}
