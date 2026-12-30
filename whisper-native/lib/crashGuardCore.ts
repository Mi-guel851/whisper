/**
 * CRASH POLICY — the pure rules behind `lib/crashGuard.ts`.
 *
 * Phase 2 split: not every captured error is a crash the user must be
 * interrupted for. The old guard published a full-screen "Whisper hit a bump"
 * card for *every* unhandled promise rejection and *every* JS error, fatal or
 * not, so a background sync rejection could seize the screen mid-conversation.
 * The rules here decide, with no React/native imports (so Node tests can pin
 * them directly):
 *
 *   1. **Severity.** Only a fatal JS error (`ErrorUtils` `isFatal`) or a render
 *      throw is *blocking* — it earns recovery UI. Unhandled rejections,
 *      non-fatal JS errors, and an unconfirmed previous-launch marker are
 *      recorded silently: log + incident history, never a card.
 *   2. **Dedupe/throttle.** The same error repeating inside a window is
 *      recorded/published once; further copies are counted, not shown. A
 *      distinct blocking error is also throttled briefly so an error loop
 *      alternating messages cannot repaint the card continuously.
 *   3. **Breadcrumbs.** A tiny ring of structural crumbs (boot stage, route
 *      family, app state, named recovery actions). Labels are sanitised to
 *      route *families* — ids, params and free text never enter the trail, so
 *      an incident record can carry it without carrying message content.
 *   4. **Auto-retry budget.** A screen boundary retries a bounded number of
 *      times with backoff, and the budget refills once the screen has rendered
 *      successfully for a while — a screen that worked all morning must not be
 *      one transient throw away from the card because it hiccuped at launch.
 */

/** The screens the recorder distinguishes, in the order a cold start visits them. */
export type BootStage = "boot" | "welcome" | "auth" | "app";

export type IncidentSeverity = "fatal" | "nonfatal";

export type IncidentSource =
  | "fatal-js"
  | "nonfatal-js"
  | "unhandled-rejection"
  | "previous-launch"
  | "render";

export type IncidentDecision = {
  severity: IncidentSeverity;
  source: IncidentSource;
  /** True only when recovery UI may cover the screen. */
  blocking: boolean;
};

/**
 * Classify one captured failure.
 *
 * `isFatal` is React Native's own verdict: uncaught exceptions arrive fatal,
 * `ErrorUtils.reportError` traffic arrives non-fatal. An *unknown* verdict
 * (`undefined` — a caller that did not say) stays fatal, preserving the old
 * behaviour for genuinely uncaught errors; only an explicit non-fatal, a
 * rejection, or an unconfirmed marker is demoted to a silent record. A
 * rejection by itself never proves the UI is broken — the promise nobody
 * awaited is usually background work whose failure the owning feature already
 * surfaces (or retries) in its own words.
 */
export function classifyIncident(input: {
  kind: "js" | "hard" | "rejection" | "render";
  isFatal?: boolean;
}): IncidentDecision {
  switch (input.kind) {
    case "rejection":
      return { severity: "nonfatal", source: "unhandled-rejection", blocking: false };
    case "hard":
      /* An unsettled marker is a guess (reloads and interrupted writes leave
         the same trace), never proof — history only, never a card. */
      return { severity: "nonfatal", source: "previous-launch", blocking: false };
    case "render":
      return { severity: "fatal", source: "render", blocking: true };
    case "js":
      return input.isFatal === false
        ? { severity: "nonfatal", source: "nonfatal-js", blocking: false }
        : { severity: "fatal", source: "fatal-js", blocking: true };
  }
}

/* ---------------------------------------------------------------------------
 * Dedupe / throttle
 * ------------------------------------------------------------------------ */

/** Same error inside this window: one record, one card, then silence. */
export const INCIDENT_DEDUPE_WINDOW_MS = 30_000;
/** Distinct blocking errors may replace the card at most this often. */
export const INCIDENT_PUBLISH_THROTTLE_MS = 1_000;

export type IncidentGateVerdict = {
  /** Append to the persisted incident log. */
  record: boolean;
  /** Publish to subscribers (the full-screen card). Blocking incidents only. */
  publish: boolean;
  /** Copies of this error suppressed since it was last recorded. */
  suppressed: number;
};

/**
 * A stable identity for "the same error again". Volatile runs (ids, counts,
 * timestamps embedded in a message) are collapsed so a loop whose message
 * embeds a counter still dedupes; the fingerprint never leaves the process.
 */
export function incidentFingerprint(source: IncidentSource, message: string): string {
  const normalised = message
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f-]{13,}/g, "#id")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  return `${source}:${normalised}`;
}

export type IncidentGate = {
  consider: (input: {
    source: IncidentSource;
    message: string;
    blocking: boolean;
    now: number;
  }) => IncidentGateVerdict;
  /** The user dismissed the card: a *distinct* fatal may publish at once. */
  noteDismissed: () => void;
  reset: () => void;
};

export function createIncidentGate(
  options: { dedupeWindowMs?: number; publishThrottleMs?: number } = {}
): IncidentGate {
  const dedupeWindowMs = options.dedupeWindowMs ?? INCIDENT_DEDUPE_WINDOW_MS;
  const publishThrottleMs = options.publishThrottleMs ?? INCIDENT_PUBLISH_THROTTLE_MS;
  const seen = new Map<string, { at: number; suppressed: number }>();
  let lastPublishedAt: number | null = null;

  return {
    consider({ source, message, blocking, now }) {
      const fingerprint = incidentFingerprint(source, message);
      const prior = seen.get(fingerprint);
      if (prior && now - prior.at < dedupeWindowMs) {
        prior.suppressed += 1;
        return { record: false, publish: false, suppressed: prior.suppressed };
      }
      const suppressed = prior?.suppressed ?? 0;
      seen.set(fingerprint, { at: now, suppressed: 0 });
      /* Bound the map: a long session must not accumulate fingerprints. */
      if (seen.size > 64) {
        for (const [key, value] of seen) {
          if (now - value.at >= dedupeWindowMs) seen.delete(key);
        }
      }
      if (!blocking) return { record: true, publish: false, suppressed };
      const throttled =
        lastPublishedAt !== null && now - lastPublishedAt < publishThrottleMs;
      if (!throttled) lastPublishedAt = now;
      /* Recorded either way: a throttled distinct fatal is still history,
         it just does not repaint a card that is already up. */
      return { record: true, publish: !throttled, suppressed };
    },
    noteDismissed() {
      /* Only the publish throttle lifts. The per-error dedupe window stays,
         so dismissing the card cannot let the same loop re-seize the screen. */
      lastPublishedAt = null;
    },
    reset() {
      seen.clear();
      lastPublishedAt = null;
    },
  };
}

/* ---------------------------------------------------------------------------
 * Breadcrumbs
 * ------------------------------------------------------------------------ */

export type BreadcrumbKind = "stage" | "route" | "app" | "action";

export type Breadcrumb = {
  kind: BreadcrumbKind;
  /** Sanitised structural label, e.g. `app`, `conversation`, `retry-screen`. */
  label: string;
  at: number;
};

export const BREADCRUMB_LIMIT = 12;

/**
 * Reduce a pathname/label to a structural family. Segments that look like ids
 * (digits, long tokens, anything with `@`/`.`/`%`) become `:id`; query strings
 * and fragments are dropped before that. `/conversation/9f2…?x=1` records as
 * `conversation/:id` — where the user was, never who with or what was said.
 */
export function sanitiseBreadcrumbLabel(raw: string): string {
  const path = raw.split(/[?#]/)[0] ?? "";
  const segments = path
    .split("/")
    .map((segment) => segment.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 4)
    .map((segment) => {
      const bare = segment.replace(/^\(|\)$/g, "");
      if (/^[a-z][a-z-]{0,31}$/.test(bare)) return bare;
      return ":id";
    });
  return segments.join("/").slice(0, 64) || "root";
}

export type BreadcrumbTrail = {
  note: (kind: BreadcrumbKind, label: string, now: number) => void;
  snapshot: () => Breadcrumb[];
  reset: () => void;
};

export function createBreadcrumbTrail(limit: number = BREADCRUMB_LIMIT): BreadcrumbTrail {
  let crumbs: Breadcrumb[] = [];
  return {
    note(kind, label, now) {
      const clean = sanitiseBreadcrumbLabel(label);
      const last = crumbs[crumbs.length - 1];
      /* Re-noting the current place is not news; keep the first arrival time. */
      if (last && last.kind === kind && last.label === clean) return;
      crumbs = [...crumbs, { kind, label: clean, at: now }].slice(-limit);
    },
    snapshot() {
      return crumbs.map((crumb) => ({ ...crumb }));
    },
    reset() {
      crumbs = [];
    },
  };
}

/**
 * The one process-wide trail. It lives in the pure core (not `crashGuard`) so
 * the screen boundary can note recovery actions and read the trail for its
 * report without importing AsyncStorage/React plumbing.
 */
const sharedTrail = createBreadcrumbTrail();

export function noteBreadcrumb(kind: BreadcrumbKind, label: string, now: number = Date.now()): void {
  try {
    sharedTrail.note(kind, label, now);
  } catch {
    /* The recorder never throws. */
  }
}

export function breadcrumbSnapshot(): Breadcrumb[] {
  return sharedTrail.snapshot();
}

/** `stage:app > route:feed > action:retry-screen`, oldest first. */
export function formatBreadcrumbs(crumbs: readonly Breadcrumb[]): string {
  return crumbs.map((crumb) => `${crumb.kind}:${crumb.label}`).join(" > ");
}

/* ---------------------------------------------------------------------------
 * Screen auto-retry budget
 * ------------------------------------------------------------------------ */

/** Silent remounts before the contained recovery card paints. */
export const AUTO_RETRY_LIMIT = 2;
/** Backoff per attempt: instant first (cold-start transients), then a beat. */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [0, 400];
/** A screen up this long has proved itself; its retry budget refills. */
export const AUTO_RETRY_STABLE_MS = 10_000;

export type AutoRetryDecision = {
  retry: boolean;
  delayMs: number;
  /** Attempts spent after this decision (reset first if the screen was stable). */
  attempts: number;
};

/**
 * Decide one render throw. `stableSince` is when the screen last began
 * rendering successfully (mount or a recovery); a throw after a stable spell
 * starts from a full budget instead of inheriting launch-time hiccups.
 */
export function decideAutoRetry(input: {
  attempts: number;
  stableSince: number | null;
  now: number;
}): AutoRetryDecision {
  const wasStable =
    input.stableSince !== null && input.now - input.stableSince >= AUTO_RETRY_STABLE_MS;
  const attempts = wasStable ? 0 : input.attempts;
  if (attempts >= AUTO_RETRY_LIMIT) return { retry: false, delayMs: 0, attempts };
  return {
    retry: true,
    delayMs: AUTO_RETRY_DELAYS_MS[attempts] ?? AUTO_RETRY_DELAYS_MS[AUTO_RETRY_DELAYS_MS.length - 1] ?? 0,
    attempts: attempts + 1,
  };
}
