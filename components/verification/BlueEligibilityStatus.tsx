import { CheckCircle2, XCircle } from "lucide-react";
import type { BlueVerificationEligibility } from "@/shared/member-verification";
import { verificationRequirements } from "@/shared/member-verification";

/** The two server-computed Blue checks; never accepts client eligibility input. */
export default function BlueEligibilityStatus({ eligibility }: { eligibility: BlueVerificationEligibility }) {
  return <div className="blue-eligibility" aria-label="Blue verification eligibility">
    {verificationRequirements(eligibility).map((item, index) => {
      const Icon = item.met ? CheckCircle2 : XCircle;
      return <div key={index} className={`blue-eligibility-row ${item.met ? "is-met" : "is-unmet"}`} data-met={item.met}>
        <span className="blue-eligibility-icon" aria-hidden="true"><Icon size={21} /></span>
        <div>
          <strong><span className="sr-only">{item.met ? "Passed: " : "Not met: "}</span>{item.label}</strong>
          <p>{index === 0 ? "Whisper Premium and Whisper Gold both qualify. A paid plan does not award a badge." : "Checked against existing recorded moderation violations over the last seven days. Private records are never shown."}</p>
        </div>
      </div>;
    })}
  </div>;
}
