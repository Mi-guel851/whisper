/**
 * The chat list's placeholder. Its card, avatar and copy geometry mirrors the
 * refreshed ChatRow so the real conversations can replace it without a layout
 * jump while the existing inbox data is loading.
 */
export default function InboxSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <ul className="inbox-conversation-list inbox-skeleton-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="inbox-skeleton-row">
          <div className="inbox-skeleton-avatar skeleton" />
          <div className="inbox-skeleton-copy">
            <div className="inbox-skeleton-heading">
              {/* Alternating widths avoid a stack of identical placeholder names. */}
              <div
                className="skeleton h-3.5 rounded-full"
                style={{ width: index % 3 === 0 ? "42%" : index % 3 === 1 ? "34%" : "51%" }}
              />
              <div className="skeleton ml-auto h-2.5 w-12 rounded-full" />
            </div>
            <div
              className="skeleton mt-2 h-3 rounded-full"
              style={{ width: index % 2 === 0 ? "68%" : "56%" }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
