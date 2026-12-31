"use client";
import { AnimatePresence } from "framer-motion";


import { setMyDisplayName } from "@/lib/chatNames";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { AtSign, Loader2, Save, Sparkles, User } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import Modal from "@/components/Modal";
import AvatarUpload from "@/components/AvatarUpload";
import { tween } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import UsernameAvailability from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";

/* --------------------------------------------------------------------------
 * Edit profile — the sheet behind the profile's "Edit profile" action.
 *
 * Everything the inline editor on /profile could do happens here, in one
 * place:
 *
 *   - display name (50 chars)
 *   - username (3–24, [a-z0-9_.], live validation, duplicate detection)
 *   - bio (140 chars with a counter)
 *   - avatar via the existing Cloudinary flow (AvatarUpload, untouched)
 *
 * Save semantics are the old page's verbatim: the button only enables when
 * something actually changed, trims before persisting, and answers the
 * one actionable database failure (unique username) with a message a user
 * can act on.
 *
 * The form seeds its state from a fresh mount, not an effect: `Modal` only
 * mounts its children while open, and the inner form is keyed by the open
 * state, so every open re-runs `useState(initial)` with the profile as it
 * stands on screen. That is what makes a closed-and-reopened editor always
 * start from current values without a setState-in-effect.
 *
 * Theme: fully token-driven — no dark-only scope. The sheet, inputs, labels
 * and states all read the semantic --theme-* variables, so this sheet looks
 * native in whatever appearance the user has set, exactly like the page
 * that opened it.
 * ------------------------------------------------------------------------ */

const BIO_LIMIT = 140;
const USERNAME_MIN = 3;
const USERNAME_MAX = 24;

type ProfileFields = {
  displayName: string;
  username: string;
  bio: string;
};

type EditProfileModalProps = {
  open: boolean;
  onClose: () => void;
  /** The profile as the page currently shows it. */
  initial: ProfileFields;
  /** Fired after a successful save so the page can re-render the display. */
  onSaved: (fields: ProfileFields) => void;
};

export default function EditProfileModal({ open, onClose, initial, onSaved }: EditProfileModalProps) {
  return <AnimatePresence propagate>{(
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      size="lg"
      glass
      className="edit-profile-modal"
      title="Edit profile"
      description="Make it yours. Save when you’re ready."
    >
      {/* Keyed remount: the form's useState seeds from `initial` each open. */}
      <ProfileEditForm
        key={open ? "open" : "closed"}
        initial={initial}
        onSaved={onSaved}
        onClose={onClose}
      />
    </Modal>
  )}</AnimatePresence>;
}

function ProfileEditForm({
  initial,
  onSaved,
  onClose,
}: {
  initial: ProfileFields;
  onSaved: (fields: ProfileFields) => void;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();

  const [fields, setFields] = useState<ProfileFields>(initial);
  // The last persisted values. Diffing against this drives the Save button's
  // enabled state — a save button that's always live invites no-op writes and
  // gives no signal that anything actually changed.
  const [saved, setSaved] = useState<ProfileFields>(initial);
  const [saving, setSaving] = useState(false);

  const update = <K extends keyof ProfileFields>(key: K, value: ProfileFields[K]) => {
    setFields((current) => ({ ...current, [key]: value }));
  };

  const usernameError = useMemo(() => {
    if (!fields.username) return "Username is required";
    if (fields.username.length < USERNAME_MIN) {
      return `At least ${USERNAME_MIN} characters`;
    }
    if (fields.username.length > USERNAME_MAX) return `Keep usernames under ${USERNAME_MAX} characters`;
    if (!/^[a-z0-9_.]+$/.test(fields.username)) return "Use letters, numbers, underscores and dots only";
    return null;
  }, [fields.username]);

  const dirty =
    fields.displayName !== saved.displayName ||
    fields.username !== saved.username ||
    fields.bio !== saved.bio;

  const availability = useUsernameAvailability(fields.username, {
    currentUsername: saved.username,
    enabled: fields.username !== saved.username,
  });

  const canSave = dirty && !usernameError && !saving && !usernameBlocksSubmit(availability);

  async function saveProfile() {
    if (!canSave) return;

    const session = await getCachedSession();
    if (!session) return;

    setSaving(true);
    const payload = {
      displayName: fields.displayName.trim(),
      username: fields.username.trim().toLowerCase(),
      bio: fields.bio.trim(),
    };
    const { error } = await supabase
      .from("profiles")
      .update({
        username: payload.username,
        bio: payload.bio,
      })
      .eq("id", session.user.id);
    if (!error) {
      try { await setMyDisplayName(payload.displayName); }
      catch (cause) { setSaving(false); showToast(safeErrorMessage(cause), { variant: "error" }); return; }
    }
    setSaving(false);

    if (error) {
      // 23505 is Postgres' unique_violation — the one failure here a user can
      // actually act on, so it gets a message they can act on.
      const duplicate = error.code === "23505" || /duplicate|unique/i.test(error.message);
      showToast(duplicate ? "That username is already taken." : safeErrorMessage(error), {
        variant: "error",
      });
      return;
    }

    setSaved(payload);
    // Reflect the trim back into the inputs, or the fields stay "dirty"
    // against their own saved values forever.
    setFields((current) => ({ ...current, displayName: payload.displayName, bio: payload.bio }));
    onSaved(payload);
    showToast("Profile updated", { variant: "success" });
    onClose();
  }

  const bioRemaining = BIO_LIMIT - fields.bio.length;

  return (
    <div className="feed-sheet-body px-5 pb-6 sm:px-6">
      {/* Avatar — the existing picker/Cloudinary flow, unchanged. Its ring
          and camera badge already read the accent tokens, so it now follows
          the user's appearance instead of a forced dark scope. */}
      <div className="flex justify-center">
        <AvatarUpload framed={false} />
      </div>

      <div className="mt-5 flex flex-col gap-4">
        <Field icon={<User size={13} />} label="Display Name" reduced={reduced}>
          <input
            value={fields.displayName}
            onChange={(event) => update("displayName", event.target.value)}
            placeholder="Your name"
            maxLength={50}
            className="w-full bg-transparent text-lg font-semibold outline-none"
            style={{ color: "var(--theme-text)" }}
          />
        </Field>

        <Field
          icon={<AtSign size={13} />}
          label="Username"
          error={availability.status === "invalid" ? null : usernameError}
          reduced={reduced}
        >
          <div className="flex min-w-0 items-center text-lg">
            <span className="shrink-0" style={{ color: "var(--theme-text-muted)" }}>
              whi-sper.me/u/
            </span>
            <input
              value={fields.username}
              onChange={(event) =>
                update(
                  "username",
                  event.target.value
                    .replace(/[^a-zA-Z0-9_.]/g, "")
                    .toLowerCase()
                )
              }
              placeholder="username"
              maxLength={24}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={Boolean(usernameError) || undefined}
              className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
              style={{ color: "var(--theme-text)" }}
            />
          </div>
        </Field>

        <UsernameAvailability
          availability={availability}
          variant="profile"
          onPick={(picked) => update("username", picked)}
        />

        <Field icon={<Sparkles size={13} />} label="Bio" reduced={reduced}>
          <textarea
            {...PROSE_INPUT_PROPS}
            value={fields.bio}
            onChange={(event) => update("bio", event.target.value.slice(0, BIO_LIMIT))}
            placeholder="Tell people a little about yourself..."
            rows={3}
            className="w-full resize-none bg-transparent outline-none"
            style={{ color: "var(--theme-text)" }}
          />
          <div
            className="text-right text-xs tabular-nums"
            style={{
              color:
                bioRemaining <= 15 ? "var(--theme-warning)" : "var(--theme-text-muted)",
            }}
          >
            {fields.bio.length}/{BIO_LIMIT}
          </div>
        </Field>
      </div>

      {/* Explicit Cancel + Save actions. The close icon and Escape still work,
          but a form should never make someone infer that dismissing a sheet is
          how to cancel edits. Both controls keep a 48px touch target. */}
      <div className="mt-5 grid grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)] gap-3">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="glass-button flex h-12 items-center justify-center rounded-[14px] text-[15px] font-semibold disabled:opacity-45"
          style={{ color: "var(--theme-text-secondary)" }}
        >
          Cancel
        </button>
        <motion.button
          type="button"
          onClick={() => {
            void saveProfile();
          }}
          disabled={!canSave}
          
          transition={tween.base}
          className="flex h-12 items-center justify-center gap-2 rounded-[14px] text-[15px] font-semibold disabled:opacity-45"
          style={{
            color: canSave ? "var(--profile-brand-ink)" : "var(--theme-text-secondary)",
            background: canSave
              ? "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))"
              : "var(--fill-1)",
            boxShadow: canSave ? "var(--elev-1)" : "none",
            border: canSave ? "none" : "1px solid var(--hairline)",
          }}
        >
          {saving && <Loader2 size={17} className="animate-spin" />}
          {!saving && dirty && <Save size={17} />}
          {saving ? "Saving..." : dirty ? "Save changes" : "Saved"}
        </motion.button>
      </div>

      {/* Unsaved-changes hint, mirrored from the old page's pinned pill. */}
      <motion.div
        initial={false}
        animate={{ opacity: dirty ? 1 : 0 }}
        transition={tween.base}
        aria-hidden={!dirty}
        className="pointer-events-none mt-3 flex justify-center"
      >
        <span
          className="rounded-full px-3.5 py-1.5 text-xs font-semibold"
          style={{
            background: "var(--fill-1)",
            border: "1px solid var(--hairline)",
            color: "var(--theme-text-secondary)",
          }}
        >
          Unsaved changes
        </span>
      </motion.div>
    </div>
  );
}

function Field({
  icon,
  label,
  error,
  children,
  reduced,
}: {
  icon: React.ReactNode;
  label: string;
  error?: string | null;
  children: React.ReactNode;
  reduced: boolean;
}) {
  return (
    <div>
      <label
        className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest"
        style={{ color: "var(--theme-text-secondary)" }}
      >
        {icon}
        {label}
      </label>
      <div
        className="mt-2 flex flex-col gap-2 rounded-2xl p-4"
        style={{
          background: "var(--fill-2)",
          border: "1px solid var(--hairline)",
        }}
      >
        {children}
      </div>
      {error && (
        <motion.p
          initial={reduced ? false : { opacity: 0, y: -3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={tween.fast}
          className="mt-1.5 text-xs font-medium"
          style={{ color: "var(--theme-error)" }}
        >
          {error}
        </motion.p>
      )}
    </div>
  );
}
