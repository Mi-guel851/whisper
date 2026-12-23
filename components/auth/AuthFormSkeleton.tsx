"use client";

import { Skeleton } from "@/components/Skeleton";
import { AuthBrand } from "./AuthShell";

/**
 * The auth form's placeholder, in the form's own geometry: the real brand,
 * then the title and subtitle lines, then label-and-input pairs and the
 * submit button, each in the slot the settled form fills.
 *
 * This stands where these screens used to park a centred spinner while the
 * session/gate check ran ("Loading..." in the middle of the card). The check
 * is usually a cache read, so the form below it was never more than a frame
 * away — this paints that frame immediately and lets the real controls
 * settle into it, instead of swapping a spinner for a form.
 */
export default function AuthFormSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <div aria-busy="true">
      <AuthBrand />
      <div aria-hidden="true">
        <Skeleton className="mt-6" height="1.7rem" width="58%" rounded="md" />
        <Skeleton className="mt-3" height="0.85rem" width="82%" rounded="sm" />
        <Skeleton className="mt-2" height="0.85rem" width="64%" rounded="sm" />
        <div className="mt-7 space-y-4">
          {Array.from({ length: fields }, (_, index) => (
            <div key={index}>
              <Skeleton height="0.7rem" width="30%" rounded="sm" />
              <Skeleton className="mt-2" height="52px" width="100%" rounded="lg" />
            </div>
          ))}
          <Skeleton height="52px" width="100%" rounded="lg" />
        </div>
      </div>
    </div>
  );
}
