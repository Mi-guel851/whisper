/** UI cadence only: parsing a login identifier never authenticates a user.
 * Supabase's session_id stays stable across token refreshes and restored launches,
 * but a fresh login gets a new one. Never persist an access/refresh token here.
 */
export type PromptSession = {
  access_token: string;
  user: { id: string; last_sign_in_at?: string; created_at?: string };
};
export function loginIdentity(session: PromptSession | null): string | null {
  if (!session) return null;
  try {
    const part = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload: unknown = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
    if (payload && typeof payload === "object" && "session_id" in payload && typeof payload.session_id === "string" && payload.session_id) {
      return `${session.user.id}:${payload.session_id}`;
    }
  } catch {
    // Older session fixtures/providers may not carry the claim. Use login time.
  }
  return `${session.user.id}:${session.user.last_sign_in_at ?? session.user.created_at ?? "legacy-login"}`;
}

type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };
export function createLoginTermsStore(storage: Storage, onError: (error: unknown) => void) {
  const accepted = new Map<string, string>();
  const key = (userId: string) => `whisper-terms-login-v1:${userId}`;
  return {
    async hasAccepted(userId: string, login: string): Promise<boolean> {
      if (accepted.get(userId) === login) return true;
      try {
        const stored = await storage.getItem(key(userId));
        return stored === login;
      } catch (error) {
        onError(error);
        return false;
      }
    },
    async accept(userId: string, login: string): Promise<void> {
      accepted.set(userId, login);
      try { await storage.setItem(key(userId), login); }
      catch (error) { onError(error); }
    },
  };
}
