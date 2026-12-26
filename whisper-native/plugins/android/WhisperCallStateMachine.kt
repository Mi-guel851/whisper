package expo.modules.notifications.whisper

import android.content.Context

/**
 * The AUTHORITATIVE NATIVE call lifecycle.
 *
 * Kotlin owns the incoming-call lifecycle independently of the React runtime:
 * receiving (RINGING), answering (CONNECTING), declining (DECLINED), caller
 * cancellation (CANCELLED), timeout (MISSED) and ring cleanup (ENDED) are all
 * recorded here, persisted across process death, and readable by JS through
 * the WhisperCallService bridge (getNativeCallState). JS reports CONNECTED /
 * RECONNECTING / ENDED once media is actually running; native never invents
 * them, and never needs JS to receive, display, accept, decline or terminate
 * a call.
 *
 * Copied into expo-notifications at prebuild by withWhisperIncomingCall.js,
 * next to WhisperIncomingCallService / WhisperIncomingCallActivity.
 *
 * Idempotence rules (races are the normal case here — a cancel packet, an
 * answer tap and a timeout can all arrive within the same second):
 *  - Terminal states (DECLINED, CANCELLED, MISSED, ENDED, FAILED) are sticky:
 *    once reached for a call id, no later transition changes them.
 *  - An answered call (CONNECTING and beyond) can never become DECLINED,
 *    CANCELLED or MISSED — a late cancel packet must not kill a call the user
 *    already answered; JS settles that ending (ENDED) itself.
 *  - One call at a time: while a live call owns the machine, a different
 *    call id cannot take it over.
 *  - Deadlines never extend: a duplicate presentation keeps the EARLIEST
 *    deadline, so a re-delivered push cannot resurrect or prolong a ring.
 */
object WhisperCallStateMachine {

  enum class State {
    INCOMING, RINGING, CONNECTING, CONNECTED, RECONNECTING,
    DECLINED, CANCELLED, MISSED, ENDED, FAILED
  }

  data class Snapshot(
    val callId: String,
    /** Wire name of the state ("RINGING", "DECLINED", …) — mirrors [State.name]. */
    val state: State,
    val deadlineAt: Long,
    val updatedAt: Long
  )

  private const val PREFS = "whisper-call-native-state"
  private const val KEY_CALL_ID = "callId"
  private const val KEY_STATE = "state"
  private const val KEY_DEADLINE = "deadlineAt"
  private const val KEY_UPDATED = "updatedAt"

  /** Corruption guard: no recorded deadline may exceed the 30s ring window
   *  shared with WhisperIncomingCall.RING_WINDOW_MS. */
  private const val MAX_RING_MS = 30000L

  fun isTerminal(state: State): Boolean = when (state) {
    State.DECLINED, State.CANCELLED, State.MISSED, State.ENDED, State.FAILED -> true
    else -> false
  }

  private fun canTransition(from: State, to: State): Boolean {
    if (from == to) return true
    if (isTerminal(from)) return false
    return when (from) {
      // Not yet answered: everything except the media states is reachable.
      State.INCOMING, State.RINGING ->
        to != State.CONNECTED && to != State.RECONNECTING
      // Answered: the cancel/decline/missed family is closed off for good.
      State.CONNECTING ->
        to == State.CONNECTED || to == State.RECONNECTING || to == State.ENDED || to == State.FAILED
      State.CONNECTED ->
        to == State.RECONNECTING || to == State.ENDED || to == State.FAILED
      State.RECONNECTING ->
        to == State.CONNECTED || to == State.ENDED || to == State.FAILED
      else -> false
    }
  }

  @Synchronized
  fun snapshot(context: Context): Snapshot? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val callId = prefs.getString(KEY_CALL_ID, null)?.takeIf { it.isNotBlank() } ?: return null
    val state = runCatching { State.valueOf(prefs.getString(KEY_STATE, "") ?: "") }.getOrNull() ?: return null
    return Snapshot(callId, state, prefs.getLong(KEY_DEADLINE, 0L), prefs.getLong(KEY_UPDATED, 0L))
  }

  private fun persist(context: Context, snapshot: Snapshot): Boolean =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_CALL_ID, snapshot.callId)
      .putString(KEY_STATE, snapshot.state.name)
      .putLong(KEY_DEADLINE, snapshot.deadlineAt)
      .putLong(KEY_UPDATED, snapshot.updatedAt)
      .commit()

  /**
   * A ringing presentation: the one entry point that may START a native ring.
   * False means "intentionally not ringing" (already ended/answered, or a
   * different call owns the ring) — the caller must not post a fallback row.
   */
  @Synchronized
  fun onRingPresent(context: Context, callId: String, deadlineAt: Long): Boolean {
    if (callId.isBlank()) return false
    val now = System.currentTimeMillis()
    val boundedDeadline = deadlineAt.coerceAtMost(now + MAX_RING_MS)
    if (boundedDeadline <= now) return false
    val current = snapshot(context)
    if (current != null && current.callId == callId) {
      if (isTerminal(current.state)) return false
      if (current.state == State.CONNECTING || current.state == State.CONNECTED ||
          current.state == State.RECONNECTING) return false
      // Duplicate delivery of the SAME ring: keep the earliest deadline so a
      // re-delivered push can never extend the ring, and normalize the entry
      // state if a previous process died between the two persists below.
      val earliest = minOf(current.deadlineAt, boundedDeadline)
      if (earliest != current.deadlineAt || current.state == State.INCOMING) {
        val normalized = if (current.state == State.INCOMING) State.RINGING else current.state
        persist(context, current.copy(state = normalized, deadlineAt = earliest, updatedAt = now))
      }
      return true
    }
    if (current != null && !isTerminal(current.state)) {
      // A different, still-live call owns the machine. An expired ring is
      // retired as MISSED first so a stuck record cannot block calls forever.
      if (current.state == State.RINGING && current.deadlineAt > 0L && current.deadlineAt <= now) {
        persist(context, current.copy(state = State.MISSED, updatedAt = now))
      } else {
        return false
      }
    }
    // INCOMING is the entry state; RINGING is the persisted result of the same
    // presentation. Recording both keeps the record honest (one synchronized
    // section, one updatedAt) without an observable intermediate state.
    val incoming = Snapshot(callId, State.INCOMING, boundedDeadline, now)
    if (!persist(context, incoming)) return false
    return persist(context, incoming.copy(state = State.RINGING))
  }

  /** Idempotent transition for `callId`; false when the move is not legal. */
  @Synchronized
  fun transition(context: Context, callId: String, to: State): Boolean {
    if (callId.isBlank()) return false
    val current = snapshot(context) ?: return false
    if (current.callId != callId) return false
    if (!canTransition(current.state, to)) return false
    if (current.state == to) return true
    return persist(context, current.copy(state = to, updatedAt = System.currentTimeMillis()))
  }

  /**
   * Ring cleanup (service stopped, notification dismissed, deadline reached).
   * Only a still-ringing call can be retired this way: an answered call keeps
   * its live state until JS reports the real ending through [transition].
   */
  @Synchronized
  fun retireRing(context: Context, callId: String, terminal: State): Boolean {
    if (callId.isBlank()) return false
    val current = snapshot(context) ?: return false
    if (current.callId != callId) return false
    if (current.state != State.INCOMING && current.state != State.RINGING) return false
    if (!canTransition(current.state, terminal)) return false
    return persist(context, current.copy(state = terminal, updatedAt = System.currentTimeMillis()))
  }
}
