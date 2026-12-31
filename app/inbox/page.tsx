import InboxScreen from "@/components/inbox/InboxScreen";

/**
 * The DM inbox page, opened instantly from the header chat icon
 * (route prefetched on header mount/press-in; rows paint cache-first
 * from the module snapshot in InboxScreen, no skeleton flash).
 */
export default function InboxPage() {
  return <InboxScreen />;
}
