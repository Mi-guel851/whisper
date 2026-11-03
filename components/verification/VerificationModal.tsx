"use client";

import { useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import VerificationCenter from "@/components/membership/VerificationCenter";
import { fetchMyVerificationStatus, type VerificationStatus } from "@/lib/verification";
import "@/app/premium/membership.css";

export default function VerificationModal({ open, onClose, onStatusChange }: {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: VerificationStatus | null) => void;
}) {
  const router = useRouter();
  const close = () => {
    onClose();
    if (onStatusChange) void fetchMyVerificationStatus().then(onStatusChange);
  };
  return <Modal open={open} onClose={close} variant="page" title="Your verification journey" description="Genuine connection. Separate human approval." size="lg" glass>
    <div className="verification-panel modal-page-body membership-page" style={{ padding: "0 24px 32px", minHeight: 0, background: "transparent" }}>
      {open && <VerificationCenter onMembershipNeeded={() => { close(); router.push("/premium#plans-heading"); }} />}
    </div>
  </Modal>;
}
